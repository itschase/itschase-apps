import crypto from "node:crypto";
import path from "node:path";
import { Readable } from "node:stream";
import express, { type Request as ExpressRequest, type Response as ExpressResponse } from "express";
import cookieParser from "cookie-parser";
import { createServer as createViteServer } from "vite";
import {
  consumeOAuthState,
  createOAuthState,
  createSession,
  deleteSession,
  getRedirectUri,
  getSession,
  isAllowedRequestOrigin,
  isDiscordAuthConfigured,
  renderOAuthCallbackHtml,
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  timingSafeEqualStrings,
  type SessionEntry
} from "./server/oauthHelpers";
import { discordBotService, type DiscordBotService } from "./server/discordBot";
import {
  CmsConflictError,
  CmsNotFoundError,
  CmsValidationError,
  cmsStore,
  type CmsStore
} from "./server/cmsStore";
import { workerBridge } from "./server/workerBridge";

const DISCORD_AUTHORIZE_URL = "https://discord.com/oauth2/authorize";
const DISCORD_TOKEN_URL = "https://discord.com/api/oauth2/token";
const DISCORD_ME_URL = "https://discord.com/api/v10/users/@me";

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/"
};

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: "none" as const,
  path: "/auth/callback"
};

export interface AppDependencies {
  store?: CmsStore;
  bot?: DiscordBotService;
  bridge?: ReturnType<typeof createWorkerBridgePlaceholder>;
}

type WorkerBridgeType = typeof workerBridge;
function createWorkerBridgePlaceholder(): WorkerBridgeType {
  return workerBridge;
}

function toWebRequest(req: ExpressRequest): Request {
  const proto = String(req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const host = req.headers.host || "localhost:3000";
  const url = new URL(req.originalUrl || req.url || "/", `${proto}://${host}`);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }
  if (!headers.has("cf-connecting-ip")) {
    const forwarded = req.headers["x-forwarded-for"];
    const ip =
      (typeof forwarded === "string" ? forwarded.split(",")[0].trim() : null) ||
      req.socket?.remoteAddress ||
      "unknown";
    headers.set("cf-connecting-ip", ip);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  return new Request(url, {
    method: req.method,
    headers,
    ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream, duplex: "half" } : {})
  } as RequestInit);
}

async function sendWebResponse(webResponse: Response, res: ExpressResponse) {
  res.status(webResponse.status);
  for (const [key, value] of webResponse.headers.entries()) {
    res.appendHeader(key, value);
  }
  if (!webResponse.body) {
    res.end();
    return;
  }
  const nodeStream = Readable.fromWeb(webResponse.body as import("node:stream/web").ReadableStream);
  nodeStream.on("error", () => {
    if (!res.writableEnded) res.destroy();
  });
  nodeStream.pipe(res);
}

export function createApp(deps: { store?: CmsStore; bot?: DiscordBotService; bridge?: WorkerBridgeType } = {}) {
  const store = deps.store ?? cmsStore;
  const bot = deps.bot ?? discordBotService;
  const bridge = deps.bridge ?? workerBridge;

  const app = express();
  app.set("trust proxy", 1);

  // Preserve exact streaming/bytes for BlockTok worker routes BEFORE express.json() consumes the stream
  app.use(["/api/blocktok", "/blocktok/inbox"], async (req, res) => {
    try {
      const request = toWebRequest(req);
      const response = await bridge.handleWorkerRequest(request);
      await sendWebResponse(response, res);
    } catch (err) {
      console.error("Worker bridge error:", err);
      if (!res.headersSent) res.status(503).json({ error: "service_unavailable" });
    }
  });

  app.use(cookieParser());
  app.use(express.json({ limit: "4mb" }));

  // Auth helpers
  function requireAdmin(req: ExpressRequest, res: ExpressResponse): SessionEntry | null {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = getSession(sid);
    if (!session) {
      res.status(401).json({ error: "authentication_required" });
      return null;
    }
    return session;
  }

  function requireOriginCsrf(req: ExpressRequest, res: ExpressResponse): boolean {
    if (!isAllowedRequestOrigin(req.headers.origin, req.headers.host)) {
      res.status(403).json({ error: "forbidden_origin" });
      return false;
    }
    return true;
  }

  // Discord OAuth endpoints
  app.get("/api/auth/url", (_req, res) => {
    const config = isDiscordAuthConfigured();
    if (!config.configured) {
      res.status(503).json({
        error: "discord_auth_not_configured",
        missing: config.missing
      });
      return;
    }

    const { state, nonce, codeChallenge } = createOAuthState();
    res.cookie(STATE_COOKIE_NAME, nonce, {
      ...STATE_COOKIE_OPTIONS,
      maxAge: 10 * 60 * 1000
    });

    const params = new URLSearchParams({
      client_id: process.env["DISCORD_CLIENT_ID"]!.trim(),
      redirect_uri: getRedirectUri("/auth/callback"),
      response_type: "code",
      scope: "identify",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      prompt: "consent"
    });
    res.json({ url: `${DISCORD_AUTHORIZE_URL}?${params.toString()}` });
  });

  app.get(["/auth/callback", "/auth/callback/"], async (req, res) => {
    const error = typeof req.query["error"] === "string" ? req.query["error"] : undefined;
    const code = typeof req.query["code"] === "string" ? req.query["code"] : undefined;
    const state = typeof req.query["state"] === "string" ? req.query["state"] : undefined;
    const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

    res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_OPTIONS);

    const consumed = consumeOAuthState(state, stateNonce);
    if (error || !code || !consumed.valid || !consumed.codeVerifier) {
      res
        .status(400)
        .type("html")
        .send(renderOAuthCallbackHtml(false, error || "Invalid or expired OAuth state."));
      return;
    }

    const adminId = process.env["ADMIN_DISCORD_USER_ID"]?.trim();
    const clientId = process.env["DISCORD_CLIENT_ID"]?.trim();
    const clientSecret = process.env["DISCORD_CLIENT_SECRET"]?.trim();
    if (!adminId || !clientId || !clientSecret) {
      res
        .status(500)
        .type("html")
        .send(renderOAuthCallbackHtml(false, "Discord admin authentication is not configured."));
      return;
    }

    try {
      const tokenResp = await fetch(DISCORD_TOKEN_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json"
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: getRedirectUri("/auth/callback"),
          code_verifier: consumed.codeVerifier
        }),
        signal: AbortSignal.timeout(8000)
      });

      const tokenData = (await tokenResp.json()) as { access_token?: string; error?: string };
      if (!tokenResp.ok || !tokenData.access_token) {
        throw new Error(tokenData.error || "Discord token exchange failed.");
      }

      const meResp = await fetch(DISCORD_ME_URL, {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
        signal: AbortSignal.timeout(6000)
      });
      if (!meResp.ok) {
        throw new Error("Failed to verify Discord user identity.");
      }
      const me = (await meResp.json()) as {
        id?: string;
        username?: string;
        global_name?: string | null;
        avatar?: string | null;
      };

      if (!me.id || !timingSafeEqualStrings(String(me.id), adminId)) {
        res
          .status(403)
          .type("html")
          .send(renderOAuthCallbackHtml(false, "This Discord account is not authorized to administer this site."));
        return;
      }

      const avatarUrl =
        me.avatar && /^[a-zA-Z0-9_]+$/.test(me.avatar)
          ? `https://cdn.discordapp.com/avatars/${encodeURIComponent(me.id)}/${encodeURIComponent(me.avatar)}.png?size=64`
          : null;

      const session = createSession(
        {
          id: String(me.id),
          username: String(me.username || "admin"),
          globalName: me.global_name ?? null,
          avatarUrl
        },
        tokenData.access_token
      );

      res.cookie(SESSION_COOKIE_NAME, session.sessionId, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000
      });
      res.type("html").send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error("Discord OAuth callback error:", err);
      res
        .status(500)
        .type("html")
        .send(renderOAuthCallbackHtml(false, "Discord verification failed."));
    }
  });

  app.get("/api/auth/status", (req, res) => {
    const config = isDiscordAuthConfigured();
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = getSession(sid);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      authenticated: Boolean(session),
      configured: config.configured,
      missing: config.missing,
      user: session ? session.user : null
    });
  });

  app.post("/api/auth/logout", (req, res) => {
    if (!requireOriginCsrf(req, res)) return;
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    deleteSession(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  // Public site & page endpoints (strictly published content only — never drafts!)
  app.get("/api/public/site", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(store.getPublicSite());
  });

  app.get("/api/public/page", (req, res) => {
    const rawSlug = typeof req.query["slug"] === "string" ? req.query["slug"] : "/";
    const page = store.getPublicPageBySlug(rawSlug);
    res.setHeader("Cache-Control", "no-store");
    if (!page) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json(page);
  });

  // Public media endpoint: ONLY serves assets referenced by a currently published revision
  app.get("/api/public/media/:id", (req, res) => {
    const asset = store.getMediaAsset(req.params.id, false);
    if (!asset) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.setHeader("Content-Type", asset.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=300");
    res.send(asset.data);
  });

  // Admin media upload & private preview endpoints (strictly gated)
  app.get("/api/admin/media", (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    res.json({ assets: store.listMediaAssets() });
  });

  app.get("/api/admin/media/:id", (req, res) => {
    if (!requireAdmin(req, res)) return;
    const asset = store.getMediaAsset(req.params.id, true);
    if (!asset) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.setHeader("Content-Type", asset.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.send(asset.data);
  });

  app.post("/api/admin/media", (req, res) => {
    const session = requireAdmin(req, res);
    if (!session) return;
    if (!requireOriginCsrf(req, res)) return;

    try {
      const { filename, mimeType, base64 } = req.body as {
        filename?: unknown;
        mimeType?: unknown;
        base64?: unknown;
      };
      if (typeof filename !== "string" || typeof mimeType !== "string" || typeof base64 !== "string") {
        res.status(400).json({ error: "invalid_upload_payload" });
        return;
      }
      const data = Buffer.from(base64, "base64");
      const asset = store.saveMediaAsset({
        filename,
        mimeType,
        data,
        actorId: session.user.id
      });
      res.status(201).json({
        asset,
        previewUrl: `/api/admin/media/${asset.id}`
      });
    } catch (err) {
      if (err instanceof CmsValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "upload_failed" });
    }
  });

  // Admin Pages & Editor endpoints (strictly gated + CSRF Origin validated on mutations)
  app.get("/api/admin/pages", (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    res.json({ pages: store.listPages(true) });
  });

  app.get("/api/admin/pages/:id", (req, res) => {
    if (!requireAdmin(req, res)) return;
    const page = store.getPage(req.params.id);
    if (!page) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({ page });
  });

  app.post("/api/admin/pages", (req, res) => {
    if (!requireAdmin(req, res)) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const page = store.createPage(req.body ?? {});
      res.status(201).json({ page });
    } catch (err) {
      if (err instanceof CmsValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "create_failed" });
    }
  });

  app.post("/api/admin/pages/:id/duplicate", (req, res) => {
    if (!requireAdmin(req, res)) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const page = store.duplicatePage(req.params.id);
      res.status(201).json({ page });
    } catch (err) {
      if (err instanceof CmsNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof CmsValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "duplicate_failed" });
    }
  });

  app.put("/api/admin/pages/:id/draft", (req, res) => {
    if (!requireAdmin(req, res)) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const body = req.body ?? {};
      if (typeof body.expectedDraftVersion !== "number") {
        res.status(400).json({ error: "expectedDraftVersion is required." });
        return;
      }
      const page = store.saveDraft(req.params.id, body);
      res.json({ page });
    } catch (err) {
      if (err instanceof CmsNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof CmsConflictError) {
        res.status(409).json({
          error: err.message,
          currentDraftVersion: err.currentDraftVersion
        });
        return;
      }
      if (err instanceof CmsValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "save_failed" });
    }
  });

  app.post("/api/admin/pages/:id/publish", (req, res) => {
    const session = requireAdmin(req, res);
    if (!session) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const body = req.body ?? {};
      const result = store.publishPage(req.params.id, {
        actorId: session.user.id,
        note: typeof body.note === "string" ? body.note : undefined,
        expectedDraftVersion:
          typeof body.expectedDraftVersion === "number" ? body.expectedDraftVersion : undefined
      });
      res.json(result);
    } catch (err) {
      if (err instanceof CmsNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof CmsConflictError) {
        res.status(409).json({
          error: err.message,
          currentDraftVersion: err.currentDraftVersion
        });
        return;
      }
      if (err instanceof CmsValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "publish_failed" });
    }
  });

  app.post("/api/admin/pages/:id/restore", (req, res) => {
    const session = requireAdmin(req, res);
    if (!session) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const body = req.body ?? {};
      if (typeof body.revisionId !== "string" || (body.mode !== "draft" && body.mode !== "publish")) {
        res.status(400).json({ error: "revisionId and mode ('draft' | 'publish') are required." });
        return;
      }
      const page = store.restoreRevision(req.params.id, {
        revisionId: body.revisionId,
        mode: body.mode,
        actorId: session.user.id,
        expectedDraftVersion:
          typeof body.expectedDraftVersion === "number" ? body.expectedDraftVersion : undefined
      });
      res.json({ page });
    } catch (err) {
      if (err instanceof CmsNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof CmsConflictError) {
        res.status(409).json({
          error: err.message,
          currentDraftVersion: err.currentDraftVersion
        });
        return;
      }
      if (err instanceof CmsValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "restore_failed" });
    }
  });

  app.post("/api/admin/pages/:id/archive", (req, res) => {
    if (!requireAdmin(req, res)) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const archived = Boolean(req.body?.archived);
      const page = store.archivePage(req.params.id, archived);
      res.json({ page });
    } catch (err) {
      if (err instanceof CmsNotFoundError) {
        res.status(404).json({ error: err.message });
        return;
      }
      if (err instanceof CmsValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "archive_failed" });
    }
  });

  // Private Discord Bot guild/permission inspection (read-only)
  app.get("/api/admin/discord/guilds", async (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    const status = await bot.getStatus();
    res.json(status);
  });

  // Private BlockTok admin workspace (isolated allowlist + non-identifying telemetry)
  app.get("/api/admin/blocktok/status", async (req, res) => {
    if (!requireAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    const snapshot = await bridge.getAdminSnapshot();
    res.json(snapshot);
  });

  app.put("/api/admin/blocktok/allowlist", (req, res) => {
    const session = requireAdmin(req, res);
    if (!session) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const { pairs, note } = req.body ?? {};
      const entry = bridge.updateAllowlist(pairs, session.user.id, note);
      res.json({
        auditEntry: entry,
        allowlist: bridge.getAllowlist()
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Invalid allowlist update." });
    }
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const port = 3000;

  if (process.env["NODE_ENV"] !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve("dist");
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(port, "0.0.0.0", () => {
    console.log(`itschase-apps server listening on http://0.0.0.0:${port}`);
  });
}

// Start HTTP server only when executed directly (not when imported by automated tests)
const isDirectRun =
  typeof process.argv[1] === "string" &&
  (process.argv[1].endsWith("server.ts") || process.argv[1].endsWith("server.js"));

if (isDirectRun) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    process.exit(1);
  });
}

// Re-export crypto so unused import lint doesn't trigger if needed
void crypto;
