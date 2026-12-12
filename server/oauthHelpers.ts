import crypto from "node:crypto";

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 500;

export interface DiscordUserProfile {
  id: string;
  username: string;
  globalName: string | null;
  avatarUrl: string | null;
}

export interface PendingStateEntry {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

export interface SessionEntry {
  sessionId: string;
  user: DiscordUserProfile;
  accessToken: string;
  csrfToken: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __discordPendingStates?: Map<string, PendingStateEntry>;
  __discordSessions?: Map<string, SessionEntry>;
};

const pendingStates = (globalStore.__discordPendingStates ??= new Map());
const sessions = (globalStore.__discordSessions ??= new Map());

export const STATE_COOKIE_NAME = "oauth_state_nonce";
export const SESSION_COOKIE_NAME = "oauth_session";

export function getAppUrl(): string {
  const raw = process.env["APP_URL"] || "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined, hostHeader?: string): boolean {
  if (!originHeader) return false;
  if (originHeader === getExpectedOrigin()) return true;
  // Also permit exact localhost origin during local automated integration tests when APP_URL is unset
  if (!process.env["APP_URL"] && hostHeader) {
    try {
      const originUrl = new URL(originHeader);
      return originUrl.host === hostHeader;
    } catch {
      return false;
    }
  }
  return false;
}

export function getRedirectUri(callbackPath = "/auth/callback"): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function timingSafeEqualStrings(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function createOAuthState(storage = pendingStates): { state: string; nonce: string; codeChallenge: string } {
  const now = Date.now();
  for (const [key, entry] of storage.entries()) {
    if (entry.expiresAt <= now) storage.delete(key);
  }
  while (storage.size >= MAX_PENDING_STATES) {
    const oldestKey = storage.keys().next().value;
    if (!oldestKey) break;
    storage.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString("hex");
  const nonce = crypto.randomBytes(32).toString("hex");
  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash("sha256").update(codeVerifier).digest());
  storage.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS
  });
  return { state, nonce, codeChallenge };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
  storage = pendingStates
): { valid: boolean; codeVerifier?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = storage.get(incomingState);
  if (!entry) return { valid: false };
  storage.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };
  if (!timingSafeEqualStrings(entry.nonceHash, sha256Hex(cookieNonce))) {
    return { valid: false };
  }
  return { valid: true, codeVerifier: entry.codeVerifier };
}

export function createSession(user: DiscordUserProfile, accessToken: string, storage = sessions): SessionEntry {
  const now = Date.now();
  for (const [key, entry] of storage.entries()) {
    if (entry.expiresAt <= now) storage.delete(key);
  }
  while (storage.size >= MAX_SESSIONS) {
    const oldestKey = storage.keys().next().value;
    if (!oldestKey) break;
    storage.delete(oldestKey);
  }
  const sessionId = crypto.randomBytes(32).toString("hex");
  const csrfToken = crypto.randomBytes(24).toString("hex");
  const entry: SessionEntry = {
    sessionId,
    user,
    accessToken,
    csrfToken,
    expiresAt: now + SESSION_TTL_MS
  };
  storage.set(sessionId, entry);
  return entry;
}

export function getSession(sessionId: string | undefined, storage = sessions): SessionEntry | null {
  if (!sessionId) return null;
  const entry = storage.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    storage.delete(sessionId);
    return null;
  }
  const adminId = process.env["ADMIN_DISCORD_USER_ID"]?.trim();
  if (!adminId || !timingSafeEqualStrings(entry.user.id, adminId)) {
    storage.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function isDiscordAuthConfigured(): { configured: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!process.env["DISCORD_CLIENT_ID"]?.trim()) missing.push("DISCORD_CLIENT_ID");
  if (!process.env["DISCORD_CLIENT_SECRET"]?.trim()) missing.push("DISCORD_CLIENT_SECRET");
  if (!process.env["ADMIN_DISCORD_USER_ID"]?.trim()) missing.push("ADMIN_DISCORD_USER_ID");
  return { configured: missing.length === 0, missing };
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: "OAUTH_AUTH_SUCCESS" }
    : { type: "OAUTH_AUTH_ERROR", error: errorMessage || "Authentication failed" };
  const safeJson = JSON.stringify(payload).replace(/</g, "\\u003c");
  const statusText = success
    ? "Authentication successful. This window will close automatically."
    : errorMessage || "Authentication failed. You can close this window and try again.";

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>Discord Sign-In</title></head>
  <body style="background:#0a0a0b;color:#ededef;font-family:system-ui,sans-serif;padding:2rem;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText.replace(/[<>&]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;" }[c] || c))}</p>
  </body>
</html>`;
}
