export const BUILD_PAIR = /^(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7}):(0|[1-9]\d{0,7})$/;
const VERSION = "(0|[1-9]\\d{0,7})\\.(0|[1-9]\\d{0,7})\\.(0|[1-9]\\d{0,7})";
export const RELEASE_TAG = {
  stable: new RegExp("^v" + VERSION + "$"),
  preview: new RegExp("^v" + VERSION + "-preview\\.([1-9]\\d{0,7})$")
};

// A local console without the private service binding has only the staging contract.
export const CATALOG_INTAKE_STATUS = {
  state: "staging_only", acceptingUploads: false, method: "POST",
  path: "/api/blocktok/v1/manifest/parts"
} as const;
export type CatalogIntakeStatus = Omit<typeof CATALOG_INTAKE_STATUS,"state"|"acceptingUploads"> & {state:"staging_only"|"owner_pilot"|"public_release"|"disabled"|"unavailable";acceptingUploads:boolean};

export type Channels = { stable: string; preview: string };
export type ManagedPolicy = { revision: number; allowlist: string[]; denied?: string[]; channels: Channels };
export type PolicyAudit = {
  id: string; timestamp: string; actorId: string; note: string;
  before: string[]; after: string[]; added: string[]; removed: string[];
  beforeDenied?: string[]; afterDenied?: string[];
  beforeChannels?: Channels; afterChannels?: Channels;
};
export type PolicySample = { minute: number; observedAt: number; pair: string };
export type SamplePage = { entries: PolicySample[]; nextBefore: number | null };
export type PolicyState = { policy: ManagedPolicy; auditLog: PolicyAudit[] };

// Internal only. The public Worker verifies the matching version using
// the project's fixed, successful workflow on GitHub before calling this.
export function registerVerifiedTestBuild(state: PolicyState, verifiedTag: string, checkedPair: string): PolicyState {
  if (!RELEASE_TAG.stable.test(verifiedTag) || checkedPair !== verifiedTag.slice(1) + ":0") return state;
  const before = state.policy;
  if (before.allowlist.includes(checkedPair) || before.denied?.includes(checkedPair) || before.allowlist.length >= 32) return state;
  const after = { ...before, revision: before.revision + 1, allowlist: [...before.allowlist, checkedPair].sort() };
  const entry: PolicyAudit = {
    id: crypto.randomUUID(), timestamp: new Date().toISOString(), actorId: "blocktok-release-verifier",
    note: "Automatically registered a newer test build verified by the repository’s successful iOS workflow.",
    before: before.allowlist, after: after.allowlist, added: [checkedPair], removed: [],
    beforeDenied: before.denied ?? [], afterDenied: before.denied ?? [],
    beforeChannels: before.channels, afterChannels: after.channels
  };
  return { policy: after, auditLog: [entry, ...state.auditLog].slice(0, 32) };
}

export type PolicyWrite = {
  expectedRevision: number; pairs: string[]; denied?: string[]; channels: Channels; note: string;
};

export function validPairs(pairs: unknown, max = 32): pairs is string[] {
  return Array.isArray(pairs) && pairs.length <= max &&
    pairs.every(p => typeof p === "string" && BUILD_PAIR.test(p)) && new Set(pairs).size === pairs.length;
}
export function migratedPolicy(text: unknown): PolicyState {
  const pairs = typeof text === "string" && text.length <= 2048 && text.trim()
    ? text.split(",").map(value => value.trim()) : [];
  const allowlist = validPairs([...new Set(pairs)]) && pairs.length <= 32
    ? [...new Set(pairs)].sort() : [];
  return { policy: { revision: 1, allowlist, channels: { stable: "latest", preview: "latest" } }, auditLog: [] };
}
export function validChannels(channels: unknown): channels is Channels {
  if (!channels || typeof channels !== "object") return false;
  const values = channels as Record<string, unknown>;
  return Object.keys(values).length === 2 && (["stable", "preview"] as const).every(key => {
    const value = values[key];
    return typeof value === "string" && (value === "latest" || value === "off" || RELEASE_TAG[key].test(value));
  });
}
export function validWrite(data: unknown): data is PolicyWrite {
  if (!data || typeof data !== "object") return false;
  const value = data as Partial<PolicyWrite>;
  return Number.isSafeInteger(value.expectedRevision) && validPairs(value.pairs)
    && (value.denied === undefined || (validPairs(value.denied, 128) && !value.denied.some(pair => value.pairs!.includes(pair))))
    && validChannels(value.channels) && typeof value.note === "string" && value.note.trim().length <= 300;
}
