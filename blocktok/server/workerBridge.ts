import crypto from "node:crypto";
import worker from "../runtime/receiver.mjs";
import { BlockTokDelivery } from "../runtime/delivery.mjs";

const EXACT_PAIR_REGEX = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7}):(0|[1-9]\d{0,7})$/;

export interface BlockTokCheckRecord {
  id: string;
  timestamp: string;
  route: "policy" | "preview" | "diagnostics";
  version?: string;
  preview?: number;
  collectLogs?: boolean;
  status: number;
}

export interface AllowlistAuditEntry {
  id: string;
  timestamp: string;
  actorId: string;
  before: string[];
  after: string[];
  added: string[];
  removed: string[];
  note: string;
}

export interface BlockTokAdminSnapshot {
  isolatedMode: true;
  allowlist: string[];
  auditLog: AllowlistAuditEntry[];
  requestCounts: {
    policy: number;
    preview: number;
    reports: number;
    session: number;
    v3Diagnostics: number;
  };
  recentChecks: BlockTokCheckRecord[];
  latestVersions: {
    stable: { tag_name: string; sha256: string; html_url: string } | null;
    preview: { tag_name: string; preview_build: number; sha256: string; html_url: string } | null;
    checkedAt: string;
  };
  bindings: {
    reportsKv: boolean;
    rateLimiter: boolean;
    durablePublisher: boolean;
    githubTokenConfigured: boolean;
    reviewKeyConfigured: boolean;
    privateTicketKeyConfigured: boolean;
    issueQueueKeyConfigured: boolean;
  };
  parityNote: string;
}

function parseAllowlistString(raw: string | undefined): string[] {
  if (!raw || !raw.trim() || raw.length > 2048) return [];
  const entries = raw.split(",").map((s) => s.trim()).filter(Boolean);
  if (entries.length > 32 || !entries.every((item) => EXACT_PAIR_REGEX.test(item))) return [];
  return [...new Set(entries)].sort();
}

function createMemoryKV() {
  const store = new Map<string, { value: string; metadata?: unknown; expiresAt: number }>();
  const purge = (key: string) => {
    const entry = store.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      store.delete(key);
      return null;
    }
    return entry;
  };
  return {
    async get(key: string, type?: string) {
      const entry = purge(key);
      if (!entry) return null;
      return type === "json" ? JSON.parse(entry.value) : entry.value;
    },
    async put(key: string, value: string, options: { expirationTtl?: number; metadata?: unknown } = {}) {
      const ttl = options.expirationTtl;
      const expiresAt = typeof ttl === "number" && ttl > 0 ? Date.now() + ttl * 1000 : Infinity;
      store.set(key, { value: String(value), metadata: options.metadata, expiresAt });
    },
    async delete(key: string) {
      return store.delete(key);
    },
    async list({ prefix = "", limit = 1000, cursor }: { prefix?: string; limit?: number; cursor?: string } = {}) {
      const keys: Array<{ name: string; metadata?: unknown }> = [];
      for (const key of [...store.keys()].sort()) {
        if (!key.startsWith(prefix)) continue;
        const entry = purge(key);
        if (entry) keys.push({ name: key, metadata: entry.metadata });
      }
      const start = cursor ? Number(cursor) || 0 : 0;
      const slice = keys.slice(start, start + limit);
      const next = start + slice.length;
      const list_complete = next >= keys.length;
      return { keys: slice, list_complete, ...(list_complete ? {} : { cursor: String(next) }) };
    }
  };
}

function createRateLimiter(maxRequests = 6, windowMs = 60_000) {
  const buckets = new Map<string, { count: number; resetAt: number }>();
  return {
    async limit({ key }: { key: string }) {
      const now = Date.now();
      let bucket = buckets.get(key);
      if (!bucket || bucket.resetAt <= now) {
        bucket = { count: 0, resetAt: now + windowMs };
        buckets.set(key, bucket);
      }
      if (bucket.count >= maxRequests) return { success: false };
      bucket.count += 1;
      return { success: true };
    }
  };
}

function createPublisherNamespace(getEnv: () => Record<string, unknown>) {
  const instances = new Map<string, BlockTokDelivery>();
  return {
    getByName(marker: string) {
      let instance = instances.get(marker);
      if (!instance) {
        const data = new Map<string, unknown>();
        let timer: ReturnType<typeof setTimeout> | null = null;
        const storage = {
          async get(key: string) {
            return structuredClone(data.get(key));
          },
          async put(key: string, value: unknown) {
            data.set(key, structuredClone(value));
          },
          async deleteAll() {
            data.clear();
            if (timer) {
              clearTimeout(timer);
              timer = null;
            }
          },
          async setAlarm(timeMs: number) {
            if (timer) clearTimeout(timer);
            const delay = Math.min(2_147_483_647, Math.max(0, timeMs - Date.now()));
            timer = setTimeout(() => {
              data.clear();
              instances.delete(marker);
            }, delay);
            timer.unref?.();
          }
        };
        instance = new BlockTokDelivery(storage, getEnv());
        instances.set(marker, instance);
      }
      return {publish:(batch:Parameters<BlockTokDelivery["publish"]>[0]&{publicMode?:string})=>batch.publicMode?
        instance!.publish(batch):Response.json({error:"diagnostic_window_unavailable"},{status:503,headers:{"Cache-Control":"no-store","Retry-After":"60"}})};
    }
  };
}

if (!globalThis.caches) {
  const entries = new Map<string, { response: Response; expiresAt: number }>();
  (globalThis as Record<string, unknown>).caches = {
    default: {
      async match(request: Request | string) {
        const key = typeof request === "string" ? request : request.url;
        const entry = entries.get(key);
        if (!entry) return undefined;
        if (entry.expiresAt <= Date.now()) {
          entries.delete(key);
          return undefined;
        }
        return entry.response.clone();
      },
      async put(request: Request | string, response: Response) {
        const key = typeof request === "string" ? request : request.url;
        const cc = response.headers.get("Cache-Control") ?? "";
        const match = /max-age=(\d+)/i.exec(cc);
        const ttlMs = match ? Number(match[1]) * 1000 : 120_000;
        if (ttlMs > 0) {
          entries.set(key, { response: response.clone(), expiresAt: Date.now() + ttlMs });
        }
      }
    }
  };
}

export function createWorkerBridge(initialAllowlist?: string) {
  let allowlist = parseAllowlistString(initialAllowlist ?? process.env["BLOCKTOK_AUTO_LOG_BUILDS"]);
  const auditLog: AllowlistAuditEntry[] = [];
  const recentChecks: BlockTokCheckRecord[] = [];
  const requestCounts = {
    policy: 0,
    preview: 0,
    reports: 0,
    session: 0,
    v3Diagnostics: 0
  };

  const REPORTS = createMemoryKV();
  const REPORT_LIMIT = createRateLimiter(6, 60_000);
  const env: Record<string, unknown> = {
    REPORTS,
    REPORT_LIMIT,
    get REVIEW_KEY() {
      return process.env["REVIEW_KEY"];
    },
    get PRIVATE_TICKET_KEY() {
      return process.env["PRIVATE_TICKET_KEY"];
    },
    get ISSUE_QUEUE_KEY() {
      return process.env["ISSUE_QUEUE_KEY"];
    },
    get GITHUB_ISSUE_CREATE_TOKEN() {
      return process.env["GITHUB_ISSUE_CREATE_TOKEN"];
    },
    get BLOCKTOK_AUTO_LOG_BUILDS() {
      return allowlist.join(",");
    }
  };
  env.BLOCKTOK_REPORT_PUBLISHER = createPublisherNamespace(() => env);

  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      Promise.resolve(promise).catch((err) => {
        console.error("Background task error:", err);
      });
    }
  };

  function recordCheck(entry: BlockTokCheckRecord) {
    recentChecks.unshift(entry);
    if (recentChecks.length > 50) recentChecks.length = 50;
  }

  async function handleWorkerRequest(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/api/blocktok/v1/policy" && request.method === "GET") {
      requestCounts.policy += 1;
      const response = await worker.fetch(request, env, ctx);
      const version = url.searchParams.get("version") ?? undefined;
      const previewRaw = url.searchParams.get("preview");
      const preview = previewRaw !== null && /^\d+$/.test(previewRaw) ? Number(previewRaw) : undefined;
      let collectLogs: boolean | undefined;
      if (response.ok) {
        try {
          const clone = response.clone();
          const data = (await clone.json()) as { collectLogs?: boolean };
          collectLogs = data.collectLogs;
        } catch {
          // ignore
        }
      }
      recordCheck({
        id: crypto.randomUUID().slice(0, 8),
        timestamp: new Date().toISOString(),
        route: "policy",
        version,
        preview,
        collectLogs,
        status: response.status
      });
      return response;
    }

    if (pathname === "/api/blocktok/v1/update/preview" && request.method === "GET") {
      requestCounts.preview += 1;
      const response = await worker.fetch(request, env, ctx);
      recordCheck({
        id: crypto.randomUUID().slice(0, 8),
        timestamp: new Date().toISOString(),
        route: "preview",
        status: response.status
      });
      return response;
    }

    if (pathname === "/api/blocktok/v1/reports" && request.method === "POST") {
      requestCounts.reports += 1;
    } else if (pathname === "/api/blocktok/v1/session" && ["POST", "PATCH"].includes(request.method)) {
      requestCounts.session += 1;
    } else if (pathname === "/api/blocktok/v3/diagnostics") {
      requestCounts.v3Diagnostics += 1;
    }

    return worker.fetch(request, env, ctx);
  }

  async function getAdminSnapshot(): Promise<BlockTokAdminSnapshot> {
    let stable: BlockTokAdminSnapshot["latestVersions"]["stable"] = null;
    let preview: BlockTokAdminSnapshot["latestVersions"]["preview"] = null;
    try {
      const [stableResp, previewResp] = await Promise.all([
        worker.fetch(new Request("https://local.internal/api/blocktok/v1/policy?version=1.0.0&preview=0"), env, ctx),
        worker.fetch(new Request("https://local.internal/api/blocktok/v1/update/preview"), env, ctx)
      ]);
      if (stableResp.ok) {
        const data = (await stableResp.json()) as {
          update?: { tag_name: string; sha256: string; html_url: string } | null;
        };
        if (data.update) {
          stable = {
            tag_name: data.update.tag_name,
            sha256: data.update.sha256,
            html_url: data.update.html_url
          };
        }
      }
      if (previewResp.ok) {
        const data = (await previewResp.json()) as {
          preview?: { tag_name: string; preview_build: number; sha256: string; html_url: string } | null;
        };
        if (data.preview) {
          preview = {
            tag_name: data.preview.tag_name,
            preview_build: data.preview.preview_build,
            sha256: data.preview.sha256,
            html_url: data.preview.html_url
          };
        }
      }
    } catch {
      // GitHub lookup failures must not break the BlockTok admin view
    }

    return {
      isolatedMode: true,
      allowlist: [...allowlist],
      auditLog: structuredClone(auditLog),
      requestCounts: { ...requestCounts },
      recentChecks: structuredClone(recentChecks),
      latestVersions: {
        stable,
        preview,
        checkedAt: new Date().toISOString()
      },
      bindings: {
        reportsKv: Boolean(env.REPORTS),
        rateLimiter: Boolean(env.REPORT_LIMIT),
        durablePublisher: Boolean(env.BLOCKTOK_REPORT_PUBLISHER),
        githubTokenConfigured: Boolean(process.env["GITHUB_ISSUE_CREATE_TOKEN"]),
        reviewKeyConfigured: Boolean(process.env["REVIEW_KEY"]),
        privateTicketKeyConfigured: Boolean(process.env["PRIVATE_TICKET_KEY"]),
        issueQueueKeyConfigured: Boolean(process.env["ISSUE_QUEUE_KEY"])
      },
      parityNote:
        "Deployed receiver carries the 1.2.75 numeric attachment fix; verify blocktok/runtime/receiver.mjs validStructure parity before cutting over."
    };
  }

  function updateAllowlist(nextPairsRaw: unknown, actorId: string, noteRaw?: unknown): AllowlistAuditEntry {
    if (!Array.isArray(nextPairsRaw)) {
      throw new Error("Allowlist must be an array of exact version:preview pairs.");
    }
    const cleaned = nextPairsRaw.map((entry) => (typeof entry === "string" ? entry.trim() : "")).filter(Boolean);
    if (cleaned.length > 32) {
      throw new Error("Allowlist supports at most 32 version:preview entries.");
    }
    for (const pair of cleaned) {
      if (!EXACT_PAIR_REGEX.test(pair)) {
        throw new Error(`Invalid version:preview pair "${pair}". Expected format like 1.2.75:0.`);
      }
    }
    const after = [...new Set(cleaned)].sort();
    const before = [...allowlist];
    const beforeSet = new Set(before);
    const afterSet = new Set(after);
    const added = after.filter((p) => !beforeSet.has(p));
    const removed = before.filter((p) => !afterSet.has(p));
    const note = typeof noteRaw === "string" ? noteRaw.trim().slice(0, 200) : "";

    allowlist = after;
    const entry: AllowlistAuditEntry = {
      id: "audit-" + crypto.randomUUID().slice(0, 10),
      timestamp: new Date().toISOString(),
      actorId,
      before,
      after,
      added,
      removed,
      note: note || "Updated isolated allowlist"
    };
    auditLog.unshift(entry);
    if (auditLog.length > 100) auditLog.length = 100;
    return structuredClone(entry);
  }

  return {
    handleWorkerRequest,
    getAdminSnapshot,
    updateAllowlist,
    getAllowlist: () => [...allowlist]
  };
}

const globalBridge = globalThis as typeof globalThis & {
  __itschaseWorkerBridge?: ReturnType<typeof createWorkerBridge>;
};
export const workerBridge = (globalBridge.__itschaseWorkerBridge ??= createWorkerBridge());
