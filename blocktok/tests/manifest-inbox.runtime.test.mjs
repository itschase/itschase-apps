import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createHash} from "node:crypto";
import {readFileSync} from "node:fs";

const require=createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions}=process.env.MINIFLARE_ENTRY
  ? await import(pathToFileURL(process.env.MINIFLARE_ENTRY).href)
  : createRequire(require.resolve("wrangler/package.json"))("miniflare");
const prefix="blocktok-manifest/inbox/v1/";
const id=n=>String(n).padStart(8,"0")+"-1111-4111-8111-111111111111";
const endpoint="https://catalog.internal/internal/manifest/inbox";
const entry=(type,username)=>({type,username,source:"auto",reasonCode:"native_"+type+"_binding",discoveredAt:"2026-12-12T00:00:00Z"});
const payload=(n,part,parts,records)=>JSON.stringify({schemaVersion:1,policyVersion:1,batchId:id(n),part,parts,records},null,2);
const bundle=fileURLToPath(new URL("../../.wrangler/blocktok-stage-bundle/manifest-stage-worker.js",import.meta.url));

test("hosted inbox groups batches, computes older counts, protects internal access, and serves exact raw bytes",async t=>{
  const mf = new Miniflare(convertV4MiniflareOptions({workers:[{name:"manifest-inbox-test",modules:true,scriptPath:bundle,
    compatibilityDate:"2026-12-12",r2Buckets:{MANIFEST_INBOX:"manifest-test"},
    durableObjects:{MANIFEST_STAGE_RUNNER:{className:"ManifestStageRunner",useSQLite:true}},
    bindings:{BLOCKTOK_MANIFEST_HOSTED_PILOT:"enabled"}}]}));
  t.after(()=>mf.dispose());
  const bucket=await mf.getR2Bucket("MANIFEST_INBOX");
  const raw=payload(1,1,2,[entry("shop","fixture_alpha"),entry("series","fixture_beta")]);
  const store=(n,p,body,parts,counts)=>bucket.put(prefix+id(n)+"/"+p+".json",body,
    {customMetadata:{parts:String(parts),digest:createHash("sha256").update(body).digest("hex"),...counts}});
  await store(1,1,raw,2);
  await new Promise(r=>setTimeout(r,10));
  for(const n of [11,3,8,2,6,7,4,9,10,5]) { await store(n,1,payload(n,1,2,[entry("shop","fixture_alpha")]),2,{shop:"1",series:"0"}); await new Promise(r=>setTimeout(r,5)); }
  await store(12,1,payload(12,1,1,[entry("shop","fixture_alpha")]),1,{shop:"1",series:"0"});
  await store(1,2,payload(1,2,2,[entry("series","fixture_beta")]),2,{shop:"0",series:"1"});
  await bucket.put("blocktok-manifest/stage/processed/"+id(2),"2026-12-17");
  const contents=async params=>{
    const r=await mf.dispatchFetch(endpoint+(params?"?"+new URLSearchParams(params):""));
    assert.equal(r.status,200);
    assert.match(r.headers.get("cache-control"),/no-store/);
    return r.json();
  };
  assert.equal((await mf.dispatchFetch("https://catalog.internal/api/blocktok/v1/manifest/inbox")).status,404);
  assert.equal((await mf.dispatchFetch(endpoint+"?id=not-an-id")).status,400);
  assert.equal((await mf.dispatchFetch(endpoint+"?id="+id(1)+"&id="+id(2))).status,400);
  const first=await contents();
  await new Promise(r=>setTimeout(r,10));
  await store(13,1,payload(13,1,1,[entry("shop","fixture_recent")]),1,{shop:"1",series:"0"});
  const second=await contents({cursor:first.nextCursor});
  assert.equal((await contents()).batches[0].id,id(13));
  assert.deepEqual((await contents({cursor:first.firstCursor})).batches,first.batches);
  assert.equal((await mf.dispatchFetch(endpoint+"?cursor=invalid")).status,400);
  assert.equal(first.batches.length,8);
  assert.equal(second.batches.length,4);
  assert.equal(second.nextCursor,null);
  assert.equal(new Set([...first.batches,...second.batches].map(b=>b.id)).size,12);
  const all=[...first.batches,...second.batches];
  assert.deepEqual(all.map(b=>b.id),[12,5,10,9,4,7,6,2,8,3,11,1].map(id));
  const [a,b,c]=[1,2,3].map(n=>all.find(b=>b.id===id(n)));
  assert.deepEqual([a.id,a.receivedParts,a.expectedParts,a.shop,a.series,a.countsComplete,a.state],
    [id(1),2,2,1,2,true,"awaiting_catalog"]);
  assert.equal(b.state,"cataloged");
  assert.equal(c.state,"incomplete");
  assert.equal(first.batches.some(b=>JSON.stringify(b).includes("fixture_")),false);
  const files=await contents({id:id(1)});
  assert.deepEqual(files.parts.map(p=>[p.part,p.counts]),[[1,{shop:1,series:1}],[2,{shop:0,series:1}]]);
  assert.deepEqual((await contents({id:id(1),part:"1",view:"records"})).records,JSON.parse(raw).records);
  const download=await mf.dispatchFetch(endpoint+"?id="+id(1)+"&part=1&view=raw");
  assert.equal(download.status,200);
  assert.match(download.headers.get("content-disposition"),/^attachment/);
  assert.equal(await download.text(),raw);
  assert.equal((await mf.dispatchFetch(endpoint+"?id="+id(1)+"&part=3&view=raw")).status,404);
  assert.equal((await bucket.head("blocktok-manifest/stage/processed/"+id(1))),null);
});

test("admin processing queues one manual run, publishes precise counts, and leaves the scheduled slot usable",async t=>{
  const mf=new Miniflare(convertV4MiniflareOptions({workers:[{name:"manifest-processing-test",modules:true,scriptPath:bundle,
    compatibilityDate:"2026-12-12",d1Databases:{MANIFEST_DB:"manifest-test"},r2Buckets:{MANIFEST_INBOX:"manifest-test"},
    durableObjects:{MANIFEST_STAGE_RUNNER:{className:"ManifestStageRunner",useSQLite:true}},
    bindings:{BLOCKTOK_MANIFEST_HOSTED_PILOT:"enabled"}}]}));
  t.after(()=>mf.dispose());
  const bucket=await mf.getR2Bucket("MANIFEST_INBOX");
  const db=await mf.getD1Database("MANIFEST_DB");
  for(const migration of ["0001_blocktok_manifest.sql","0002_blocktok_stage_receipt.sql"]){
    const sql=readFileSync(new URL("../migrations/"+migration,import.meta.url),"utf8");
    await db.exec(sql.replace(/^--[^\n]*\n/gm,"").replace(/\n/g," "));
  }
  const append=async(n,parts,records)=>{
    const body=payload(n,1,parts,records);
    await bucket.put(prefix+id(n)+"/1.json",body,{customMetadata:{parts:String(parts),digest:createHash("sha256").update(body).digest("hex")}});
  };
  const processing=endpoint.replace("/inbox","/processing");
  const status=async()=> (await mf.dispatchFetch(processing)).json();
  const after=async(source)=>{
    for(let i=0;i<90;i++){
      const state=await status();
      if(!state.active&&state.last?.source===source) return state.last;
      await new Promise(r=>setTimeout(r,150));
    }
    throw Error("Processing status did not settle");
  };
  const noRun=await status();
  assert.equal(noRun.last,null);
  assert.equal(noRun.active,null);
  assert.match(noRun.nextRunAt,/T04:15:00\.000Z$/);
  await append(1,1,[entry("shop","fixture_alpha"),entry("shop","fixture_alpha"),entry("series","fixture_beta")]);
  await append(2,2,[entry("shop","fixture_incomplete")]);
  await new Promise(r=>setTimeout(r,25));
  const response=await mf.dispatchFetch(processing,{method:"POST"});
  assert.equal(response.status,202,await response.clone().text());
  assert.equal((await response.json()).status,"queued");
  const double=await mf.dispatchFetch(processing,{method:"POST"});
  assert.ok([409,429].includes(double.status));
  const manual=await after("manual");
  assert.deepEqual([manual.batches,manual.received,manual.added,manual.duplicates,manual.deferredBatches,manual.moved],[1,3,2,1,1,0]);
  await append(3,1,[entry("series","fixture_beta"),entry("series","fixture_gamma")]);
  await new Promise(r=>setTimeout(r,25));
  const ns=await mf.getDurableObjectNamespace("MANIFEST_STAGE_RUNNER");
  await ns.getByName("catalog").schedule(Date.now());
  const scheduled=await after("scheduled");
  assert.deepEqual([scheduled.batches,scheduled.received,scheduled.added,scheduled.duplicates,scheduled.deferredBatches],[1,2,1,1,1]);
  const receipts=await db.prepare("SELECT run_id FROM blocktok_manifest_stage_receipt ORDER BY run_id").all();
  assert.equal(receipts.results.length,2);
  assert.match(receipts.results[0].run_id,/^\d{4}-\d{2}-\d{2}$/);
  assert.match(receipts.results[1].run_id,/^manual-/);
  assert.equal(await db.prepare("SELECT sum(countOfUsernames) AS count FROM blocktok_manifest").first("count"),3);
});
