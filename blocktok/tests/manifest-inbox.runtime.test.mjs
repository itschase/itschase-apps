import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import {createHash} from "node:crypto";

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
  await store(1,2,payload(1,2,2,[entry("series","fixture_beta")]),2,{shop:"0",series:"1"});
  for(let n=2;n<=11;n++) await store(n,1,payload(n,1,2,[entry("shop","fixture_alpha")]),2,{shop:"1",series:"0"});
  await store(12,1,payload(12,1,1,[entry("shop","fixture_alpha")]),1,{shop:"1",series:"0"});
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
  const second=await contents({cursor:first.nextCursor});
  assert.equal(first.batches.length,8);
  assert.equal(second.batches.length,4);
  assert.equal(second.nextCursor,null);
  assert.equal(new Set([...first.batches,...second.batches].map(b=>b.id)).size,12);
  const [a,b,c]=first.batches;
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
