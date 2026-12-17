import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import test from "node:test";
import {commitManifestRun, planManifestRun, prepareManifestRecords, readManifestRows, processManifestRecords} from "../runtime/manifest.mjs";

function dbFixture() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0001_blocktok_manifest.sql", import.meta.url), "utf8"));
  return {db, d1: {
    prepare(sql) { return { bind(...args) {return { sql, args, async all(){return {results:db.prepare(sql).all(...args)};}, async first(){return db.prepare(sql).get(...args)??null;} };} }; },
    async batch(statements) {
      db.exec("BEGIN");
      try { for (const {sql,args} of statements) db.prepare(sql).run(...args); db.exec("COMMIT"); }
      catch (e) {db.exec("ROLLBACK"); throw e;}
    }
  }};
}
const make = (username, discoveredAt = "2026-03-12T00:00:00Z", type = "shop") => ({username,discoveredAt,type});
function add(db, key, count, prefix) {
  const values = Array.from({length:count},(_,i)=>"'"+prefix+i+"'");
  db.prepare("INSERT INTO blocktok_manifest VALUES (?, 'shop', '2026-03', ?, ?)").run(key,values.join(";"),count);
}
test("dedups case, retains earliest valid UTC date, quarantines ties and rejects invalid dates",()=>{
  const prep=prepareManifestRecords([
    make("ALpha"),make("@alpha","2026-01-12T00:00:00.000Z","series"),
    make("tie"),make("tie",undefined,"series"),make("invalid","2026-02-30T00:00:00Z"),make("bad\n")
  ]);
  assert.equal(prep.invalid,2); assert.equal(prep.conflicts,1);
  assert.deepEqual(prep.candidates.map(({username,date,type})=>[username,date,type]),[["alpha","2026-01","series"]]);
});
test("pages through skipped rows for global dedup and selects the smallest eligible count",async()=>{
  const {db,d1}=dbFixture(); add(db,1,10011,"full"); add(db,2,7038,"smaller"); add(db,3,9410,"larger");
  const prep=prepareManifestRecords([make("full0",undefined,"series"),...Array.from({length:5},(_,i)=>make("fresh"+i))]);
  const plan=await planManifestRun(prep,readManifestRows(d1,1));
  assert.equal(plan.alreadyKnown,1); assert.deepEqual(plan.updates.map(r=>[r.key,r.countOfUsernames]),[[2,7043]]);
  await commitManifestRun(d1,0,plan);
  const replay=await planManifestRun(prep,readManifestRows(d1,2));
  assert.equal(await commitManifestRun(d1,1,replay),false);
  assert.equal(db.prepare("SELECT revision FROM blocktok_manifest_revision").get().revision,1);
});
test("crossing 10k is allowed then rolls over; ties choose oldest row key",async()=>{
  const {db,d1}=dbFixture(); add(db,1,9998,"first"); add(db,2,9998,"second");
  const plan=await planManifestRun(prepareManifestRecords(Array.from({length:5},(_,i)=>make("one"+i))),readManifestRows(d1));
  assert.deepEqual(plan.updates.map(r=>[r.key,r.countOfUsernames]),[[1,10003]]);
  await commitManifestRun(d1,0,plan);
  const next=await planManifestRun(prepareManifestRecords(Array.from({length:5},(_,i)=>make("two"+i))),readManifestRows(d1));
  assert.deepEqual(next.updates.map(r=>[r.key,r.countOfUsernames]),[[2,10003]]);
  await commitManifestRun(d1,1,next);
  const last=await planManifestRun(prepareManifestRecords([make("three")]),readManifestRows(d1));
  assert.equal(last.inserts[0].countOfUsernames,1);
});
test("atomically moves an earlier discovery and fences stale plans",async()=>{
  const {db,d1}=dbFixture(); add(db,1,2,"creator");
  const plan=await planManifestRun(prepareManifestRecords([make("creator0","2026-01-02T00:00:01Z","series")]),readManifestRows(d1));
  assert.equal(plan.updates[0].usernames,"'creator1'");
  assert.equal(plan.inserts[0].date,"2026-01");
  await assert.rejects(commitManifestRun(d1,0,{...plan,inserts:[{...plan.inserts[0],type:"invalid"}]}));
  assert.equal(db.prepare("SELECT revision FROM blocktok_manifest_revision").get().revision,0);
  assert.equal(db.prepare("SELECT countOfUsernames FROM blocktok_manifest WHERE key=1").get().countOfUsernames,2);
  await commitManifestRun(d1,0,plan);
  await assert.rejects(commitManifestRun(d1,0,plan));
  assert.equal(db.prepare("SELECT count(*) AS n FROM blocktok_manifest").get().n,2);
});
test("splits oversized appends into lossless byte-safe inserts and rejects corrupt rows",async()=>{
  const prep=prepareManifestRecords([make("alpha"),make("beta"),make("gamma")]);
  const plan=await planManifestRun(prep,[],{byteBudget:14});
  assert.deepEqual(plan.inserts.map(r=>[r.usernames,r.countOfUsernames]),[["'alpha';'beta'",2],["'gamma'",1]]);
  await assert.rejects(planManifestRun(prep,[{key:1,type:"shop",date:"2026-03",usernames:"'alpha'",countOfUsernames:2}]),/count mismatch/);
});
test("processor skips all D1 calls when no valid input and commits an approved dataset via its entry point",async()=>{
  assert.equal((await processManifestRecords({},[])).candidates,0);
  const {db,d1}=dbFixture();
  const stats=await processManifestRecords(d1,[make("new"),make("NEW")]);
  assert.equal(stats.candidates,1); assert.equal(stats.insertedRows,1);
  assert.equal(db.prepare("SELECT usernames FROM blocktok_manifest").get().usernames,"'new'");
  const replay=await processManifestRecords(d1,[make("new")]);
  assert.equal(replay.insertedRows+replay.updatedRows,0);
  assert.equal(replay.alreadyKnown,1);
});
