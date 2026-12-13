import { BUILD_PAIR, type PolicySample, type SamplePage } from "../shared/blockTokConfig";

export const SAMPLE_RETENTION_MS = 24 * 60 * 60 * 1000;
export const SAMPLE_PAGE_SIZE = 12;

export interface SampleSql {
  exec<T extends Record<string, string | number | null>>(query: string, ...bindings: (string | number)[]): {
    toArray(): T[];
  };
}

export function createSampleTable(sql: SampleSql) {
  sql.exec("CREATE TABLE IF NOT EXISTS blocktok_version_checks (minute INTEGER PRIMARY KEY, observed_at INTEGER NOT NULL, pair TEXT NOT NULL)");
  sql.exec("CREATE INDEX IF NOT EXISTS blocktok_version_checks_expiry ON blocktok_version_checks (observed_at)");
}
export function putSample(sql: SampleSql, pair: string, observedAt: number) {
  if (!BUILD_PAIR.test(pair)) return;
  sql.exec("INSERT OR IGNORE INTO blocktok_version_checks (minute, observed_at, pair) VALUES (?, ?, ?)",
    Math.floor(observedAt / 60_000), observedAt, pair);
}
export function getSamplePage(sql: SampleSql, now: number, before?: number): SamplePage {
  const rows = sql.exec<PolicySample>(
    "SELECT minute, observed_at AS observedAt, pair FROM blocktok_version_checks WHERE observed_at > ? AND minute < ? ORDER BY minute DESC LIMIT ?",
    now - SAMPLE_RETENTION_MS, before ?? Number.MAX_SAFE_INTEGER, SAMPLE_PAGE_SIZE + 1
  ).toArray();
  const entries = rows.slice(0, SAMPLE_PAGE_SIZE);
  return { entries, nextBefore: rows.length > SAMPLE_PAGE_SIZE ? entries[entries.length-1].minute : null };
}
export function expireSamples(sql: SampleSql, now: number) {
  sql.exec("DELETE FROM blocktok_version_checks WHERE observed_at <= ?", now - SAMPLE_RETENTION_MS);
  const first = sql.exec<{ oldest: number | null }>("SELECT MIN(observed_at) AS oldest FROM blocktok_version_checks").toArray()[0]?.oldest;
  return first == null ? null : first + SAMPLE_RETENTION_MS;
}
export function nextSampleExpiry(sql: SampleSql) {
  const first = sql.exec<{ oldest: number | null }>("SELECT MIN(observed_at) AS oldest FROM blocktok_version_checks").toArray()[0]?.oldest;
  return first == null ? null : first + SAMPLE_RETENTION_MS;
}
