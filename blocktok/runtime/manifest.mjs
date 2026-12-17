// Contract: BlockTok/docs/blocktok-storing-known-accounts.md, sections 4–6.
import { MONTH_USERNAME_BYTE_BUDGET, planMonthlyUsernameAppend } from "./manifest-capacity.mjs";
export const ROLLOVER = 10_000;
const handle = /^[a-z0-9_.]{1,64}$/;
const month = /^\d{4}-(0[1-9]|1[0-2])$/;
const types = new Set(["shop", "series"]);
const token = /^'([a-z0-9_.]{1,64})'$/;
const bucket = (type, date) => type + ":" + date;
const order = (a, b) => a.countOfUsernames - b.countOfUsernames || a.key - b.key;

export function manifestRecordAccumulator(maxUnique = Infinity) {
  const best = new Map();
  let invalid = 0;
  function add(record) {
    const username = typeof record?.username === "string" ? record.username.toLowerCase().replace(/^@/, "") : "";
    const discoveredAt = record?.discoveredAt;
    if (!handle.test(username) || !types.has(record?.type) || typeof discoveredAt !== "string" ||
        !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(discoveredAt)) {invalid++; return false;}
    const ms = Date.parse(discoveredAt);
    const canonical = discoveredAt.includes(".") ? discoveredAt : discoveredAt.slice(0,-1) + ".000Z";
    if (!Number.isFinite(ms) || new Date(ms).toISOString() !== canonical) {invalid++; return false;}
    merge(username,record.type,ms,false);
    return true;
  }
  function merge(username,type,ms,conflict) {
    const previous=best.get(username);
    if (!previous && best.size>=maxUnique) throw new Error("Final unique-candidate budget exceeded");
    if (!previous || ms<previous.ms) best.set(username,{username,ms,type,conflict:!!conflict});
    else if (ms===previous.ms && (conflict || type!==previous.type)) previous.conflict=true;
  }
  function finish() {
    const candidates=[];
    for (const row of best.values()) if (!row.conflict) {
      row.date=new Date(row.ms).toISOString().slice(0,7);
      candidates.push(row);
    }
    candidates.sort((a,b) => a.ms - b.ms || (a.username < b.username ? -1 : a.username > b.username ? 1 : 0));
    return {candidates,invalid,conflicts:best.size-candidates.length};
  }
  return {add,merge,finish,compact:()=>Array.from(best.values(),x=>[x.username,x.type,x.ms,x.conflict])};
}
export function prepareManifestRecords(records) {
  const state=manifestRecordAccumulator();
  for(const record of records) state.add(record);
  return state.finish();
}

// Only called with evidence-approved records. Read a paged snapshot using the
// revision guard below; never apply a plan computed from a stale snapshot.
export async function planManifestRun(prepared, storedRows, {byteBudget = MONTH_USERNAME_BYTE_BUDGET} = {}) {
  if (!prepared.candidates.length) return {updates: [], inserts: [], alreadyKnown: 0, moved:0};
  const candidates = new Map(prepared.candidates.map(x => [x.username, x]));
  const groups = new Map(prepared.candidates.map(x => [bucket(x.type, x.date), []]));
  const found = new Map();
  const updates = new Map();
  const inserts = [];
  for await (const stored of storedRows) {
    const row = {...stored};
    if (!Number.isSafeInteger(row.key) || row.key < 1 || !types.has(row.type) || !month.test(row.date) ||
        !Number.isSafeInteger(row.countOfUsernames) || row.countOfUsernames < 0 || typeof row.usernames !== "string")
      throw new Error("Invalid manifest row");
    const tokens = row.usernames ? row.usernames.split(";") : [];
    if (tokens.length !== row.countOfUsernames) throw new Error("Manifest count mismatch");
    const seen = new Set();
    for (const entry of tokens) {
      const name = token.exec(entry)?.[1];
      if (!name || seen.has(name)) throw new Error("Invalid manifest token");
      seen.add(name);
      if (candidates.has(name)) {
        if (found.has(name)) throw new Error("Candidate is duplicated in catalog");
        found.set(name, row.date > candidates.get(name).date ? row : null);
      }
    }
    if (row.countOfUsernames < ROLLOVER) groups.get(bucket(row.type, row.date))?.push(row);
  }
  const removals = new Map();
  const additions = new Map();
  let alreadyKnown = 0;
  for (const item of prepared.candidates) {
    const old = found.get(item.username);
    if (old === null) { alreadyKnown++; continue; }
    if (old) {
      if (!removals.has(old)) removals.set(old, new Set());
      removals.get(old).add(item.username);
    }
    const group = bucket(item.type, item.date);
    if (!additions.has(group)) additions.set(group, []);
    additions.get(group).push(item.username);
  }
  for (const [row, names] of removals) {
    row.usernames = row.usernames.split(";").filter(v => !names.has(v.slice(1, -1))).join(";");
    row.countOfUsernames -= names.size;
    updates.set(row.key, row);
  }
  for (const [group, names] of additions) {
    const rows = groups.get(group);
    const [type,date] = group.split(":");
    let pending = names;
    while (pending.length) {
      const result = rows.filter(row => row.countOfUsernames < ROLLOVER).sort(order)
        .find(row => planMonthlyUsernameAppend(row.usernames, pending, byteBudget).status === "append");
      if (result) {
        const planned = planMonthlyUsernameAppend(result.usernames, pending, byteBudget);
        result.usernames = planned.usernames;
        result.countOfUsernames += planned.appendedCount;
        updates.set(result.key, result);
        break;
      }
      let take = 0, bytes = 0;
      for (const name of pending) {
        bytes += name.length + 2 + (take ? 1 : 0);
        if (bytes > byteBudget) break;
        take++;
      }
      if (!take) throw new Error("Manifest entry exceeds byte budget");
      const next = planMonthlyUsernameAppend("", pending.slice(0,take), byteBudget);
      inserts.push({ type, date, usernames: next.usernames, countOfUsernames: next.appendedCount });
      pending = pending.slice(take);
    }
  }
  return {updates: [...updates.values()], inserts, alreadyKnown, moved:[...removals.values()].reduce((n,set)=>n+set.size,0)};
}

export async function commitManifestRun(db, expectedRevision, plan, receipt=null) {
  if (!plan.updates.length && !plan.inserts.length && !receipt) return false;
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= Number.MAX_SAFE_INTEGER)
    throw new Error("Invalid catalog revision");
  const fence = db.prepare(`INSERT INTO blocktok_manifest_revision (id, revision) VALUES
    (1, CASE WHEN (SELECT revision FROM blocktok_manifest_revision WHERE id = 1) = ? THEN ? ELSE -1 END)
    ON CONFLICT(id) DO UPDATE SET revision = excluded.revision`).bind(expectedRevision, expectedRevision + 1);
  const replace = plan.updates.map(r => db.prepare(
    "UPDATE blocktok_manifest SET usernames = ?, countOfUsernames = ? WHERE key = ?")
    .bind(r.usernames, r.countOfUsernames, r.key));
  const create = plan.inserts.map(r => db.prepare(
    "INSERT INTO blocktok_manifest (type, date, usernames, countOfUsernames) VALUES (?, ?, ?, ?)")
    .bind(r.type, r.date, r.usernames, r.countOfUsernames));
  const ledger=receipt ? [db.prepare("INSERT INTO blocktok_manifest_stage_receipt (run_id, stats) VALUES (?, ?)").bind(receipt.runId,JSON.stringify(receipt.stats))] : [];
  await db.batch(plan.updates.length || plan.inserts.length ? [fence, ...replace, ...create, ...ledger] : ledger);
  return true;
}

export async function* readManifestRows(db, pageSize = 16) {
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 24) throw new Error("Invalid manifest page size");
  let after = 0;
  while (true) {
    const {results} = await db.prepare(
      "SELECT key, type, date, usernames, countOfUsernames FROM blocktok_manifest WHERE key > ? ORDER BY key LIMIT ?")
      .bind(after, pageSize).all();
    yield* results;
    if (results.length < pageSize) return;
    after = results.at(-1).key;
  }
}

// Caller passes records from a sealed inbox snapshot after evidence-policy
// revalidation. All Worker D1 reads should use one first-primary Session.
export async function processManifestRecords(db, records, {runId, prepared: suppliedPreparation}={}) {
  const prepared = suppliedPreparation ?? prepareManifestRecords(records);
  const stats = { invalid: prepared.invalid, conflicts: prepared.conflicts, candidates: prepared.candidates.length, alreadyKnown:0, updatedRows:0, insertedRows:0 };
  if (!prepared.candidates.length && !runId) return stats;
  const source = typeof db.withSession === "function" ? db.withSession("first-primary") : db;
  const head = await source.prepare("SELECT revision FROM blocktok_manifest_revision WHERE id = 1").bind().first();
  if (!Number.isSafeInteger(head?.revision) || head.revision < 0) throw new Error("Catalog migration missing");
  const plan = await planManifestRun(prepared, readManifestRows(source,4));
  const final={...stats, alreadyKnown:plan.alreadyKnown, moved:plan.moved, updatedRows:plan.updates.length, insertedRows:plan.inserts.length,
    ...(Number.isSafeInteger(prepared.receivedRecords)?{receivedRecords:prepared.receivedRecords}:{})};
  await commitManifestRun(source, head.revision, plan, runId ? {runId,stats:final} : null);
  return final;
}
