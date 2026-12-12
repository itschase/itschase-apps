import type { AuthStore } from "../server";
import { createCmsStore, CmsConflictError, CmsNotFoundError, CmsValidationError, type CmsStore, type MediaAsset } from "./cmsStore";
import { createOAuthState, consumeOAuthState, createSession, getSession, type PendingStateEntry, type SessionEntry } from "./oauthHelpers";
import type { PageDocument } from "../shared/cmsTypes";

export interface StateStorage {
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
  constructor(private readonly storage: StateStorage) {}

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
