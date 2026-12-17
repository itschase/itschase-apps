const encoder = new TextEncoder();

/** The documented limit is decimal bytes; keep headroom for the rest of the row. */
export const D1_ROW_BYTE_LIMIT = 2_000_000;
export const MONTH_USERNAME_BYTE_BUDGET = 1_800_000;

/**
 * The wire and bucket format accepts canonical ASCII handles, not display names.
 * The upstream verifier owns platform-specific identifier rules and proof.
 */
function isCanonicalHandle(value) {
  return typeof value === "string" && value.length > 0 && !/[^a-z0-9_.]/.test(value);
}

export function estimateMonthlyUsernameCapacity(averageUsernameBytes, byteBudget = MONTH_USERNAME_BYTE_BUDGET) {
  if (!Number.isFinite(averageUsernameBytes) || averageUsernameBytes <= 0 || !Number.isSafeInteger(byteBudget) || byteBudget < 0) {
    throw new RangeError("Expected a positive average username width and a nonnegative byte budget");
  }
  // Each token contributes two quotes and one separator, except the final token.
  return Math.floor((byteBudget + 1) / (averageUsernameBytes + 3));
}

/**
 * Plan a change to one monthly bucket without touching D1. The caller passes
 * already-verified, globally reconciled additions in deterministic order.
 * Never return partial write data on overflow or corrupt existing state.
 */
export function planMonthlyUsernameAppend(existing, additions, byteBudget = MONTH_USERNAME_BYTE_BUDGET) {
  if (typeof existing !== "string" || !Array.isArray(additions) ||
      !Number.isSafeInteger(byteBudget) || byteBudget < 0 || byteBudget >= D1_ROW_BYTE_LIMIT) {
    throw new TypeError("Invalid month bucket inputs");
  }
  const seen = new Set();
  for (const token of existing ? existing.split(";") : []) {
    const handle = token.slice(1, -1);
    if (!token.startsWith("'") || !token.endsWith("'") || !isCanonicalHandle(handle) || seen.has(handle)) {
      return { status: "invalid-existing" };
    }
    seen.add(handle);
  }
  const existingBytes = encoder.encode(existing).byteLength;
  let projectedBytes = existingBytes;
  const pending = [];
  for (const handle of additions) {
    if (!isCanonicalHandle(handle)) return { status: "invalid-addition" };
    if (seen.has(handle)) continue;
    seen.add(handle);
    projectedBytes += encoder.encode(handle).byteLength + 2 + (projectedBytes > 0 ? 1 : 0);
    pending.push(handle);
  }
  if (!pending.length) return { status: "unchanged", byteCount: existingBytes };
  if (projectedBytes > byteBudget) {
    return { status: "would-overflow", existingBytes, projectedBytes, byteBudget, pendingCount: pending.length };
  }
  const suffix = pending.map(handle => "'" + handle + "'").join(";");
  return {
    status: "append",
    byteCount: projectedBytes,
    appendedCount: pending.length,
    usernames: existing ? existing + ";" + suffix : suffix,
  };
}
