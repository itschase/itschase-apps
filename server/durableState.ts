import { migratedPolicy, registerVerifiedTestBuild, validWrite, type PolicyState } from "../blocktok/shared/config";
import { createSampleTable, expireSamples, getSamplePage, nextSampleExpiry, putSample, SAMPLE_RETENTION_MS, type SampleSql } from "../blocktok/server/samples";
import type { AuthStore } from "../server";
import { createCmsStore, CmsConflictError, CmsNotFoundError, CmsValidationError, type CmsStore, type MediaAsset } from "./cmsStore";
import { createOAuthState, consumeOAuthState, createSession, getSession, type PendingStateEntry, type SessionEntry } from "./oauthHelpers";
import type { PageDocument } from "../shared/cmsTypes";

export interface StateStorage {
  sql: SampleSql;
  getAlarm(): Promise<number | null>;
  setAlarm(scheduledTime: number): Promise<void>;
  kv: {
    get<T>(key: string): T | undefined;
    put<T>(key: string, value: T): void;
    delete(key: string): boolean;
    list<T>(options?: { prefix?: string }): Iterable<[string, T]>;
  };
  transactionSync<T>(fn: () => T): T;
}
type MediaMeta = Omit<MediaAsset, "data">;
const CMS_METHODS = new Set<keyof CmsStore>([
  "listPages", "getPage", "createPage", "duplicatePage", "saveDraft", "publishPage", "restoreRevision",
  "archivePage", "getPublicSite", "getPublicPageBySlug", "saveMediaAsset", "listMediaAssets", "getMediaAsset"
]);
const READS = new Set(["listPages", "getPage", "getPublicSite", "getPublicPageBySlug", "listMediaAssets", "getMediaAsset"]);
const CHUNK_BYTES = 60_000;
type CmsError = { type: "conflict" | "not_found" | "invalid"; message: string; version?: number };
type Result = { value: unknown } | { error: CmsError };

function readBytes(storage: StateStorage, prefix: string, count: number): Buffer {
  const parts: Uint8Array[] = [];
  for (let i = 0; i < count; i++) {
    const part = storage.kv.get<Uint8Array>(prefix + i);
    if (!part) throw new Error("Incomplete stored document");
    parts.push(part);
  }
  return Buffer.concat(parts);
}

function writeBytes(storage: StateStorage, prefix: string, bytes: Uint8Array, previous: number): number {
  let count = 0;
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
    storage.kv.put(prefix + count++, new Uint8Array(bytes.subarray(offset, offset + CHUNK_BYTES)));
  }
  for (let i = count; i < previous; i++) storage.kv.delete(prefix + i);
  return count;
}

export class DurableSiteState {
  private lastRecordedMinute = -1;
  constructor(private readonly storage: StateStorage) {
    const { sql, kv } = storage;
    storage.transactionSync(() => {
      createSampleTable(sql);
      if (kv.get("blocktok:check-migrated:v2")) return;
      const now = Date.now();
      for (const [key, sample] of kv.list<{ minute: number; pair: string }>({ prefix: "blocktok:check:" })) {
        const seen = sample.minute * 60_000;
        if (Number.isSafeInteger(seen) && seen <= now && seen > now - SAMPLE_RETENTION_MS) putSample(sql, sample.pair, seen);
        kv.delete(key);
      }
      kv.put("blocktok:check-migrated:v2", true);
    });
  }

  blockTokPolicy(seed: unknown, write?: unknown, actorId?: string) {
    return this.storage.transactionSync(() => {
      const kv = this.storage.kv;
      const key = "blocktok:policy:v1";
      let state = kv.get<PolicyState>(key);
      if (!state) {
        state = migratedPolicy(seed);
        kv.put(key, state);
      }

      // Carry forward the exact previous production build's diagnostics policy.
      // Apply once; later owner edits or explicit denials always take precedence.
      const rolloutKey = "blocktok:rollout:1.4.0:287";
      if (!kv.get(rolloutKey)) {
        const before = state.policy, pair = "1.4.0:287";
        if (before.allowlist.includes("1.3.5:286") && !before.allowlist.includes(pair) &&
            !before.denied?.includes(pair) && before.allowlist.length < 32) {
          const after = { ...before, revision: before.revision + 1, allowlist: [...before.allowlist, pair].sort() };
          const audit = {
            id: crypto.randomUUID(), timestamp: new Date().toISOString(), actorId: "blocktok-release",
            note: "Carried forward opt-in diagnostic eligibility to the verified 1.4.0 build.",
            before: before.allowlist, after: after.allowlist, added: [pair], removed: [],
            beforeDenied: before.denied ?? [], afterDenied: before.denied ?? [],
            beforeChannels: before.channels, afterChannels: before.channels
          };
          state = { policy: after, auditLog: [audit, ...state.auditLog].slice(0, 32) };
          kv.put(key, state);
        }
        kv.put(rolloutKey, true);
      }
      if (write === undefined) return { state };
      if (!actorId || !validWrite(write)) return { error: "invalid_config" as const };
      const before = state.policy;
      if (write.expectedRevision !== before.revision) return { error: "stale_config" as const };
      const after = { revision: before.revision + 1, allowlist: [...write.pairs].sort(),
        denied: [...(write.denied ?? before.denied ?? [])].sort(), channels: write.channels };
      if (after.denied.some(pair => after.allowlist.includes(pair))) return { error: "invalid_config" as const };
      const entry = {
        id: crypto.randomUUID(), timestamp: new Date().toISOString(), actorId, note: write.note.trim(),
        before: before.allowlist, after: after.allowlist,
        added: after.allowlist.filter(pair => !before.allowlist.includes(pair)),
        removed: before.allowlist.filter(pair => !after.allowlist.includes(pair)),
        beforeDenied: before.denied ?? [], afterDenied: after.denied,
        beforeChannels: before.channels, afterChannels: after.channels
      };
      const next = { ...state, policy: after, auditLog: [entry, ...state.auditLog].slice(0, 32) };
      kv.put(key, next);
      return { state: next, auditEntry: entry };
    });
  }

  registerVerifiedBlockTokTest(tag: string, pair: string) {
    return this.storage.transactionSync(() => {
      const key = "blocktok:policy:v1";
      const old = this.storage.kv.get<PolicyState>(key) ?? migratedPolicy(undefined);
      const updated = registerVerifiedTestBuild(old, tag, pair);
      if (updated !== old) this.storage.kv.put(key, updated);
      return updated.policy;
    });
  }

  private async ensureSampleAlarm() {
    const next = nextSampleExpiry(this.storage.sql);
    if (next === null) return;
    const scheduled = await this.storage.getAlarm();
    if (scheduled === null || scheduled > next) await this.storage.setAlarm(Math.max(Date.now() + 1, next));
  }

  async recordSample(pair: string) {
    const now = Date.now();
    const minute = Math.floor(now / 60_000);
    if (minute === this.lastRecordedMinute) return;
    putSample(this.storage.sql, pair, now);
    await this.ensureSampleAlarm();
    this.lastRecordedMinute = minute;
  }

  async blockTokSamples(before?: number) {
    await this.ensureSampleAlarm();
    return getSamplePage(this.storage.sql, Date.now(), before);
  }

  async expireBlockTokSamples() {
    const now = Date.now();
    const next = expireSamples(this.storage.sql, now);
    if (next !== null) await this.storage.setAlarm(Math.max(now + 1, next));
  }

  cms(method: keyof CmsStore, args: unknown[]): Result {
    if (!CMS_METHODS.has(method)) throw new Error("Unknown CMS operation");
    try {
      return this.storage.transactionSync(() => {
        const kv = this.storage.kv;
        const index = new Map(kv.list<number>({ prefix: "page:" }));
        const pages = new Map<string, PageDocument>();
        const oldPages = new Map<string, string>();
        for (const [key, count] of index) {
          const id = key.slice(5);
          const json = readBytes(this.storage, "page-bytes:" + id + ":", count).toString("utf8");
          oldPages.set(id, json);
          pages.set(id, JSON.parse(json));
        }
        const media = new Map<string, MediaAsset>();
        const mediaIndex = new Map(kv.list<{ meta: MediaMeta; chunks: number }>({ prefix: "media:" }));
        for (const { meta, chunks } of mediaIndex.values()) {
          media.set(meta.id, {
            ...meta,
            get data() { return readBytesForAsset(meta.id, chunks); }
          });
        }
        const readBytesForAsset = (id: string, chunks: number) => readBytes(this.storage,"media-bytes:" + id + ":",chunks);
        const store = createCmsStore(pages, media);
        if (method === "saveMediaAsset") {
          const input = args[0] as { data: Uint8Array };
          args = [{ ...input, data: Buffer.from(input.data) }];
        }
        const value = (store[method] as (...args: unknown[]) => unknown)(...args);
        if (!READS.has(method)) {
          for (const [id, page] of pages) {
            const json = JSON.stringify(page);
            if (oldPages.get(id) === json) continue;
            const key = "page:" + id;
            const count = writeBytes(this.storage, "page-bytes:" + id + ":", Buffer.from(json), index.get(key) ?? 0);
            kv.put(key, count);
          }
          for (const [id, asset] of media) {
            const key = "media:" + id;
            const prior = mediaIndex.get(key);
            if (prior && prior.meta.published === asset.published) continue;
            if (prior) {
              kv.put(key, { ...prior, meta: { ...prior.meta, published: asset.published } });
            } else {
              const { data, ...meta } = asset;
              const chunks = writeBytes(this.storage, "media-bytes:" + id + ":", data, 0);
              kv.put(key, { meta, chunks });
            }
          }
        }
        // Do not transfer a Buffer subclass or a storage-backed getter across RPC.
        if (method === "getMediaAsset" && value) {
          const { data, ...meta } = value as MediaAsset;
          return { value: { ...meta, data: new Uint8Array(data) } };
        }
        return { value };
      });
    } catch (err) {
      if (err instanceof CmsConflictError) return { error: { type: "conflict", message: err.message, version: err.currentDraftVersion } };
      if (err instanceof CmsNotFoundError) return { error: { type: "not_found", message: err.message } };
      if (err instanceof CmsValidationError) return { error: { type: "invalid", message: err.message } };
      throw err;
    }
  }

  auth(method: keyof AuthStore, args: unknown[]): unknown {
    const kv = this.storage.kv;
    return this.storage.transactionSync(() => {
      switch (method) {
        case "createOAuthState": {
          const states = new Map<string, PendingStateEntry>();
          for (const [key, value] of kv.list<PendingStateEntry>({ prefix: "oauth:" })) {
            if (value.expiresAt > Date.now()) states.set(key.slice(6), value);
            else kv.delete(key);
          }
          // Reject excess requests instead of evicting a live owner login.
          if (states.size >= 1000) throw new Error("OAuth is busy. Try again later.");
          const result = createOAuthState(states);
          kv.put("oauth:" + result.state, states.get(result.state)!);
          return result;
        }
        case "consumeOAuthState": {
          const [state, nonce] = args as [string | undefined, string | undefined];
          if (!state || !nonce || !/^[a-f0-9]{64}$/.test(state)) return { valid: false };
          const key = "oauth:" + state;
          const entry = kv.get<PendingStateEntry>(key);
          if (!entry) return { valid: false };
          kv.delete(key);
          return consumeOAuthState(state, nonce, new Map([[state, entry]]));
        }
        case "createSession": {
          const [user] = args as [SessionEntry["user"]];
          const keyPrefix = "session:";
          const entries = kv.list<SessionEntry>({ prefix: keyPrefix });
          const active = [...entries].filter(([key, entry]) => {
            if (entry.expiresAt > Date.now()) return true;
            kv.delete(key);
            return false;
          }).sort((a, b) => a[1].expiresAt - b[1].expiresAt);
          while (active.length >= 500) kv.delete(active.shift()![0]);
          const entry = createSession(user, "", new Map());
          kv.put(keyPrefix + entry.sessionId, entry);
          return entry;
        }
        case "getSession": {
          const [id] = args as [string | undefined];
          if (!id || !/^[a-f0-9]{64}$/.test(id)) return null;
          const key = "session:" + id;
          const entry = kv.get<SessionEntry>(key);
          if (!entry) return null;
          const result = getSession(id, new Map([[id, entry]]));
          if (!result) kv.delete(key);
          return result;
        }
        case "deleteSession": {
          const [id] = args as [string | undefined];
          if (id && /^[a-f0-9]{64}$/.test(id)) kv.delete("session:" + id);
          return;
        }
        default: throw new Error("Unknown auth operation");
      }
    });
  }
}

export type SiteStateRemote = Pick<DurableSiteState, "cms" | "auth"> | {
  cms(method: keyof CmsStore, args: unknown[]): Promise<Result>;
  auth(method: keyof AuthStore, args: unknown[]): Promise<unknown>;
};
type AsyncCms = { [K in keyof CmsStore]: (...args: Parameters<CmsStore[K]>) => Promise<ReturnType<CmsStore[K]>> };

export function createStateClients(getState: () => SiteStateRemote) {
  const store = new Proxy({} as AsyncCms, {
    get(_target, method: keyof CmsStore) {
      if (!CMS_METHODS.has(method)) return undefined;
      return async (...args: unknown[]) => {
        if (method === "saveMediaAsset") {
          const input = args[0] as { data: Buffer };
          args = [{ ...input, data: new Uint8Array(input.data) }];
        }
        const result = await getState().cms(method, args);
        if ("error" in result) {
          const err = result.error;
          if (err.type === "conflict") throw new CmsConflictError(err.message, err.version!);
          if (err.type === "not_found") throw new CmsNotFoundError(err.message);
          throw new CmsValidationError(err.message);
        }
        if (method === "getMediaAsset" && result.value) {
          const asset = result.value as Omit<MediaAsset, "data"> & { data: Uint8Array };
          return { ...asset, data: Buffer.from(asset.data) };
        }
        return result.value;
      };
    }
  });
  const auth: AuthStore = {
    createOAuthState: async () => await getState().auth("createOAuthState", []) as ReturnType<AuthStore["createOAuthState"]>,
    consumeOAuthState: async (state, nonce) => await getState().auth("consumeOAuthState", [state, nonce]) as ReturnType<AuthStore["consumeOAuthState"]>,
    createSession: async (user) => await getState().auth("createSession", [user]) as ReturnType<AuthStore["createSession"]>,
    getSession: async (id) => await getState().auth("getSession", [id]) as ReturnType<AuthStore["getSession"]>,
    deleteSession: async (id) => { await getState().auth("deleteSession", [id]); }
  };
  return { store, auth };
}
