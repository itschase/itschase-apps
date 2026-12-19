import { Readable } from "node:stream";
import express, { type Request as ExpressRequest, type Response as ExpressResponse } from "express";
import cookieParser from "cookie-parser";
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
import { type PolicyAudit, type PolicyState, type SamplePage, type Channels, type CatalogIntakeStatus, CATALOG_INTAKE_STATUS, validWrite } from "./blocktok/shared/config";
import { workerBridge } from "./blocktok/server/workerBridge";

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
  github?:(input:Parameters<import("./server/githubCleanup").Cleanup["admin"]>[0])=>Promise<object>;
  notifications?:(action:string,input:unknown,actor:string)=>Promise<object>;
  store?: AsyncFacade<CmsStore>;
  bot?: DiscordBotService;
  bridge?: WorkerBridgeType;
  auth?: AuthStore;
  useLocalReceiver?: boolean;
  blockTokConsoleReadOnly?: boolean;
  blockTokBlacklistCountRefresh?: () => Promise<Response>;
  blockTokCatalogManifest?: (query: string) => Promise<Response>;
  blockTokCatalogInbox?: (query: string) => Promise<Response>;
  blockTokCatalogProcessing?: (start: boolean) => Promise<Response>;
  blockTokDiagnosticWindow?: (action: "status"|"post"|"download", id?: string) => Promise<Response|undefined>;
  managedBlockTok?: {
    catalog?: () => Promise<CatalogIntakeStatus>;
    get: () => Promise<PolicyState>;
    samples: (before?: number) => Promise<SamplePage>;
    builds: (request: Request) => Promise<string[] | null>;
    resolve: (request: Request, channels: Channels) => Promise<{
      stable: unknown; preview: unknown; checkedAt: string;
    }>;
    save: (write: unknown, actorId: string) => Promise<{ error: string } | { state: PolicyState; auditEntry: PolicyAudit }>;
    bindings: () => Awaited<ReturnType<WorkerBridgeType["getAdminSnapshot"]>>["bindings"];
  };
}

type WorkerBridgeType = typeof workerBridge;
type AsyncFacade<T> = { [K in keyof T]: T[K] extends (...a: infer P) => infer R ? (...a: P) => R | Promise<R> : never };
export type AuthStore = AsyncFacade<{ createOAuthState: typeof createOAuthState; consumeOAuthState: typeof consumeOAuthState; createSession: typeof createSession; deleteSession: typeof deleteSession; getSession: typeof getSession }>;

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

import { createPublicRepoReader } from "./shared/repoReader";
import { normalizeRepository, sanitizeRepositoryProps } from "./shared/featuredRepos";
import type { ColumnsProps, PageBlock } from "./shared/cmsTypes";

function publishedRepositories(blocks: PageBlock[], result: PageBlock[] = []): PageBlock[] {
  for (const b of blocks) {
    if (result.length >= 12) break;
    if (b.type === "repository" && sanitizeRepositoryProps(b.props).repository) result.push(b);
    else if (b.type === "columns") {
      for (const col of (b.props as ColumnsProps).columns) publishedRepositories(col, result);
    } else if (b.children) publishedRepositories(b.children, result);
  }
  return result;
}

export function createApp(deps: AppDependencies = {}) {
  const readRepository = createPublicRepoReader((input, init) => fetch(input, init));
  const store = deps.store ?? cmsStore;
  const auth = deps.auth ?? { createOAuthState, consumeOAuthState, createSession, deleteSession, getSession };
  const bot = deps.bot ?? discordBotService;
  const bridge = deps.bridge ?? workerBridge;

  const app = express();
  app.set("trust proxy", 1);

  // Preserve exact streaming/bytes for BlockTok worker routes BEFORE express.json() consumes the stream
  if (deps.useLocalReceiver !== false) app.use(["/api/blocktok", "/blocktok/inbox"], async (req, res) => {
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
  async function requireAdmin(req: ExpressRequest, res: ExpressResponse): Promise<SessionEntry | null> {
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = await auth.getSession(sid);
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
  app.get("/api/auth/url", async (_req, res) => {
    const config = isDiscordAuthConfigured();
    if (!config.configured) {
      res.status(503).json({
        error: "discord_auth_not_configured",
        missing: config.missing
      });
      return;
    }

    const { state, nonce, codeChallenge } = await auth.createOAuthState();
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

    const consumed = await auth.consumeOAuthState(state, stateNonce);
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

      const session = await auth.createSession(
        {
          id: String(me.id),
          username: String(me.username || "admin"),
          globalName: me.global_name ?? null,
          avatarUrl
        },
        "" // Discord access is only needed for the identity lookup above.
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

  app.get("/api/auth/status", async (req, res) => {
    const config = isDiscordAuthConfigured();
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const session = await auth.getSession(sid);
    res.setHeader("Cache-Control", "no-store");
    res.json({
      authenticated: Boolean(session),
      configured: config.configured,
      missing: config.missing,
      user: session ? session.user : null
    });
  });

  app.post("/api/auth/logout", async (req, res) => {
    if (!requireOriginCsrf(req, res)) return;
    const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    await auth.deleteSession(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  // Public site & page endpoints (strictly published content only — never drafts!)
  app.get("/api/public/site", async (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(await store.getPublicSite());
  });

  app.get("/api/public/page", async (req, res) => {
    const rawSlug = typeof req.query["slug"] === "string" ? req.query["slug"] : "/";
    const page = await store.getPublicPageBySlug(rawSlug);
    res.setHeader("Cache-Control", "no-store");
    if (!page) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json(page);
  });

  // Public media endpoint: ONLY serves assets referenced by a currently published revision
  app.get("/api/public/featured-repository", async (req, res) => {
    try {
      const { slug, block } = req.query;
      if (typeof slug !== "string" || slug.length > 80 || typeof block !== "string" || !/^[a-zA-Z0-9_-]{1,36}$/.test(block)) {
        return res.status(400).json({ error: "invalid_selection" });
      }
      const page = await store.getPublicPageBySlug(slug);
      const match = page && publishedRepositories(page.blocks).find(b => b.id === block);
      if (!match) return res.status(404).json({ error: "not_featured" });
      res.json({ snapshot: await readRepository(sanitizeRepositoryProps(match.props)) });
    } catch {
      res.status(503).json({ error: "repository_stats_unavailable" });
    }
  });

  app.get("/api/admin/featured-repository", async (req, res) => {
    if (!await requireAdmin(req,res)) return;
    const p = sanitizeRepositoryProps({
      repository: normalizeRepository(req.query.repository),
      stats: typeof req.query.stats === "string" && req.query.stats.length <= 125 ? req.query.stats.split(",") : [],
      commitLimit: typeof req.query.commits === "string" ? Number(req.query.commits) : 0,
      showCommitMessages: req.query.messages === "1",
      showRelease: req.query.release === "1",
      showReleaseDate: req.query.releaseDate === "1",
      showReleaseAssets: req.query.releaseAssets === "1"
    });
    if (!p.repository) return res.status(400).json({error:"invalid_repository"});
    res.set("Cache-Control", "no-store").json({ snapshot: await readRepository(p) });
  });

  app.get("/api/public/media/:id", async (req, res) => {
    const asset = await store.getMediaAsset(req.params.id, false);
    if (!asset) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.setHeader("Content-Type", asset.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=300");
    res.send(asset.data);
  });

  // A saved notifier explicitly publishes only the selected image at its avatar URL.
  app.get("/api/public/build-avatar/:id",async(req,res)=>{
    const id=req.params.id;
    if(!/^media-[a-f0-9-]{12}$/.test(id)||!deps.notifications){res.sendStatus(404);return}
    const url=new URL("/api/public/build-avatar/"+id,getRedirectUri()).href;
    const check=await deps.notifications("avatar",{url},"");
    if(!("public" in check)||check.public!==true){res.sendStatus(404);return}
    const asset=await store.getMediaAsset(id,true);
    if(!asset){res.sendStatus(404);return}
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Cache-Control","public, max-age=60");
    res.type(asset.mimeType).send(asset.data);
  });

  // Admin media upload & private preview endpoints (strictly gated)
  app.get("/api/admin/media", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    res.json({ assets: await store.listMediaAssets() });
  });

  app.get("/api/admin/media/:id", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    const asset = await store.getMediaAsset(req.params.id, true);
    if (!asset) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.setHeader("Content-Type", asset.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "no-store");
    res.send(asset.data);
  });

  app.post("/api/admin/media", async (req, res) => {
    const session = await requireAdmin(req, res);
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
      const asset = await store.saveMediaAsset({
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
  app.get("/api/admin/pages", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    res.json({ pages: await store.listPages(true) });
  });

  app.get("/api/admin/pages/:id", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    const page = await store.getPage(req.params.id);
    if (!page) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    res.json({ page });
  });

  app.post("/api/admin/pages", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const page = await store.createPage(req.body ?? {});
      res.status(201).json({ page });
    } catch (err) {
      if (err instanceof CmsValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      res.status(500).json({ error: "create_failed" });
    }
  });

  app.post("/api/admin/pages/:id/duplicate", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const page = await store.duplicatePage(req.params.id);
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

  app.put("/api/admin/pages/:id/draft", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const body = req.body ?? {};
      if (typeof body.expectedDraftVersion !== "number") {
        res.status(400).json({ error: "expectedDraftVersion is required." });
        return;
      }
      const page = await store.saveDraft(req.params.id, body);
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

  app.post("/api/admin/pages/:id/publish", async (req, res) => {
    const session = await requireAdmin(req, res);
    if (!session) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const body = req.body ?? {};
      const result = await store.publishPage(req.params.id, {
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

  app.post("/api/admin/pages/:id/restore", async (req, res) => {
    const session = await requireAdmin(req, res);
    if (!session) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const body = req.body ?? {};
      if (typeof body.revisionId !== "string" || (body.mode !== "draft" && body.mode !== "publish")) {
        res.status(400).json({ error: "revisionId and mode ('draft' | 'publish') are required." });
        return;
      }
      const page = await store.restoreRevision(req.params.id, {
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

  app.post("/api/admin/pages/:id/archive", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      const archived = Boolean(req.body?.archived);
      const page = await store.archivePage(req.params.id, archived);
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
    if (!await requireAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    const status = await bot.getStatus();
    res.json(status);
  });

  app.all("/api/admin/github", async (req,res)=>{
    res.setHeader("Cache-Control","no-store");
    if(!await requireAdmin(req,res))return;
    if(!["GET","POST"].includes(req.method)){res.sendStatus(405);return}
    if(req.method==="POST"&&!requireOriginCsrf(req,res))return;
    if(!deps.github){res.status(503).json({error:"Start the Cloudflare runtime to use GitHub Management."});return}
    try{
      const result=await deps.github(req.method==="GET"?{action:"read"}:req.body??{});
      res.status("error" in result?400:200).json(result);
    }catch{res.status(503).json({error:"GitHub Management unavailable. Check the installation, Actions write permission and Worker bindings."})}
  });

  // Owner-only notifier controls, including explicit credential reveal via same-origin POST.
  app.all("/api/admin/build-notifiers",async(req,res)=>{
    const session=await requireAdmin(req,res);
    if(!session)return;
    if(!["GET","POST"].includes(req.method)){res.sendStatus(405);return}
    if(req.method==="POST"&&!requireOriginCsrf(req,res))return;
    res.setHeader("Cache-Control","no-store");
    try{
      if(!deps.notifications)throw Error();
      const result=await deps.notifications(req.method==="GET"?"read":req.body?.action,req.body||{},session.user.id);
      res.status("error" in result?400:200).json(result);
    }catch{res.status(503).json({error:"Notifier storage unavailable"})}
  });

  const diagnosticWindow = async (req: ExpressRequest, res: ExpressResponse) => {
    res.setHeader("Cache-Control", "private, no-store");
    if(!await requireAdmin(req,res))return;
    const action=req.params.id?"download":req.method==="POST"?"post":"status";
    if(action==="post"&&!requireOriginCsrf(req,res))return;
    try{
      const result=await deps.blockTokDiagnosticWindow?.(action,String(req.params.id??""));
      if(result)await sendWebResponse(result,res);else res.status(503).json({error:"diagnostic_queue_unavailable"});
    }catch{if(!res.headersSent)res.status(503).json({error:"diagnostic_queue_unavailable"});else res.destroy();}
  };
  app.get("/api/admin/blocktok/diagnostic-log/:id",diagnosticWindow);
  app.get("/api/admin/blocktok/diagnostic-window",diagnosticWindow);
  app.post("/api/admin/blocktok/diagnostic-window",diagnosticWindow);

  const catalogProcessing = async (req: ExpressRequest, res: ExpressResponse) => {
    res.setHeader("Cache-Control", "no-store");
    if (!await requireAdmin(req, res)) return;
    const start = req.method === "POST";
    if (start && !requireOriginCsrf(req, res)) return;
    try {
      const result = await deps.blockTokCatalogProcessing?.(start);
      if (!result) {res.status(503).json({error:"intake_unavailable"});return;}
      if (result.status===409) {res.status(409).json({error:"catalog_busy"});return;}
      if (result.status===429) {res.status(429).json({error:"catalog_cooldown"});return;}
      if (!result.ok) {res.status(503).json({error:"intake_unavailable"});return;}
      await sendWebResponse(result, res);
    } catch {
      if (!res.headersSent) res.status(503).json({error:"intake_unavailable"});
      else res.destroy();
    }
  };
  app.get("/api/admin/blocktok/catalog-processing",catalogProcessing);
  app.post("/api/admin/blocktok/catalog-processing",catalogProcessing);

  app.get("/api/admin/blocktok/catalog-inbox", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!await requireAdmin(req, res)) return;
    const query = new URL(req.originalUrl, "https://apps.invalid").search;
    if (query.length > 2500) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    try {
      const response = await deps.blockTokCatalogInbox?.(query);
      if (response) await sendWebResponse(response, res);
      else res.status(503).json({ error: "intake_unavailable" });
    } catch {
      if (!res.headersSent) res.status(503).json({ error: "intake_unavailable" });
      else res.destroy();
    }
  });

  app.post("/api/admin/blocktok/blacklist-count", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!await requireAdmin(req, res) || !requireOriginCsrf(req,res)) return;
    try {
      const result = await deps.blockTokBlacklistCountRefresh?.();
      if (result?.status === 409) { res.status(409).json({error:"catalog_busy"}); return; }
      if (result?.ok) { await sendWebResponse(result,res); return; }
    } catch {}
    if (!res.headersSent) res.status(503).json({error:"manifest_unavailable"});
    else res.destroy();
  });

  app.get("/api/admin/blocktok/catalog-manifest", async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    if (!await requireAdmin(req, res)) return;
    const query = new URL(req.originalUrl, "https://apps.invalid").search;
    if (query.length > 2500) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    try {
      const response = await deps.blockTokCatalogManifest?.(query);
      if (response) await sendWebResponse(response, res);
      else res.status(503).json({ error: "manifest_unavailable" });
    } catch {
      if (!res.headersSent) res.status(503).json({ error: "manifest_unavailable" });
      else res.destroy();
    }
  });

  app.get("/api/admin/blocktok/status", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    if (deps.managedBlockTok) {
      try {
        const { policy, auditLog } = await deps.managedBlockTok.get();
        const channels: Channels = { ...policy.channels, stable: "latest" };
        const request = toWebRequest(req);
        const [latestVersions, releasedBuilds, catalogIntake] = await Promise.all([
          deps.managedBlockTok.resolve(request, channels),
          deps.managedBlockTok.builds(request),
          deps.managedBlockTok.catalog?.() ?? CATALOG_INTAKE_STATUS
        ]);
        res.json({
          ...policy, channels, auditLog, managed: true, policyReadOnly: false,
          latestVersions, releasedBuilds, catalogIntake,
          bindings: deps.managedBlockTok.bindings()
        });
      } catch {
        res.status(503).json({ error: "policy_unavailable" });
      }
      return;
    }
    const snapshot = await bridge.getAdminSnapshot();
    res.json({ ...snapshot, policyReadOnly: deps.blockTokConsoleReadOnly === true, catalogIntake: CATALOG_INTAKE_STATUS });
  });

  app.get("/api/admin/blocktok/checks", async (req, res) => {
    if (!await requireAdmin(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    const before = req.query.before;
    if (before !== undefined && (typeof before !== "string" || !/^[1-9]\d{0,9}$/.test(before))) {
      res.status(400).json({ error: "invalid_cursor" });
      return;
    }
    if (!deps.managedBlockTok) {
      res.json({ entries: [], nextBefore: null });
      return;
    }
    try {
      res.json(await deps.managedBlockTok.samples(before === undefined ? undefined : Number(before)));
    } catch {
      res.status(503).json({ error: "version_checks_unavailable" });
    }
  });

  app.put("/api/admin/blocktok/config", async (req, res) => {
    const session = await requireAdmin(req, res);
    if (!session || !requireOriginCsrf(req, res)) return;
    res.setHeader("Cache-Control", "no-store");
    const managed = deps.managedBlockTok;
    if (!managed || !validWrite(req.body) || req.body.channels.stable !== "latest") {
      res.status(400).json({ error: "invalid_config" });
      return;
    }
    try {
      const current = await managed.get();
      if (current.policy.revision !== req.body.expectedRevision) {
        res.status(409).json({ error: "Settings changed in another session. Refresh and review again." });
        return;
      }
      // Verify only a changed explicit selection; pausing and logging changes never depend on GitHub.
      const channels: Channels = req.body.channels;
      const check = { stable: "off", preview: "off" };
      if (channels.preview.startsWith("v") && channels.preview !== current.policy.channels.preview) check.preview = channels.preview;
      if (check.stable !== "off" || check.preview !== "off") {
        const releases = await managed.resolve(new Request(new URL("/api/admin/blocktok/config", req.get("Origin")!)), check);
        if ((check.stable !== "off" && !releases.stable) || (check.preview !== "off" && !releases.preview)) {
          res.status(422).json({ error: "GitHub did not return a verified release for the selected channel and tag." });
          return;
        }
      }
      const result = await managed.save(req.body, session.user.id);
      if ("error" in result) res.status(result.error === "stale_config" ? 409 : 400).json(result);
      else res.json(result);
    } catch {
      res.status(503).json({ error: "policy_unavailable" });
    }
  });

  app.put("/api/admin/blocktok/allowlist", async (req, res) => {
    const session = await requireAdmin(req, res);
    if (!session) return;
    if (!requireOriginCsrf(req, res)) return;
    try {
      if (deps.blockTokConsoleReadOnly || deps.managedBlockTok) {
        res.status(409).json({ error: "policy_read_only" });
        return;
      }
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

  app.use("/api", (_req, res) => { res.status(404).json({ error: "not_found" }); });
  app.use("/auth", (_req, res) => { res.status(404).json({ error: "not_found" }); });
  return app;
}
