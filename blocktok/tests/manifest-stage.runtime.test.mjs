import assert from "node:assert/strict";
import {createHash,createPublicKey,randomBytes,verify} from "node:crypto";
import {readFileSync,mkdtempSync} from "node:fs";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import test from "node:test";
import {runManifestStage} from "../runtime/manifest-stage-runner.mjs";
import {verifyStageManifestCapability} from "../runtime/manifest-stage-policy.mjs";

const require=createRequire(import.meta.url);
const {Miniflare,convertV4MiniflareOptions}=process.env.MINIFLARE_ENTRY
  ? await import(pathToFileURL(process.env.MINIFLARE_ENTRY).href)
  : createRequire(require.resolve("wrangler/package.json"))("miniflare");

const keyA="integration-fixture-only-ingress-key-01234";
const keyIssuer="integration-fixture-only-issuer-key-123456";
const keyB="integration-fixture-only-runner-key-012345";
const origin="http://localhost";
const intake=origin+"/internal/blocktok/manifest/v1/parts";
const run=origin+"/internal/blocktok/manifest/v1/run";
const idA="11111111-1111-4111-8111-111111111111";
const idB="22222222-2222-4222-8222-222222222222";
const bundle=fileURLToPath(new URL("../../.wrangler/blocktok-stage-bundle/manifest-stage-worker.js",import.meta.url));

async function fixture(t){
  const storage=mkdtempSync(".wrangler/blocktok-stage-test-");
  const keys=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const bindings={MANIFEST_STAGE_ISSUER_KEY:keyIssuer,MANIFEST_STAGE_CLIENT_VERSION:"1.3.4",
    MANIFEST_STAGE_CLIENT_PREVIEW:"0",MANIFEST_STAGE_SIGNING_JWK:JSON.stringify(await crypto.subtle.exportKey("jwk",keys.privateKey)),
    MANIFEST_STAGE_CAPABILITY_KEY:randomBytes(32).toString("base64url")};
  const fixtureSigner={bindings,publicKey:await crypto.subtle.exportKey("jwk",keys.publicKey)};
  const start=()=>new Miniflare(convertV4MiniflareOptions({resourcePersistencePath:storage,workers:[{name:"manifest-stage-test", modules:true,scriptPath:bundle,compatibilityDate:"2026-12-12",
    d1Databases:{MANIFEST_DB:"manifest-test"},r2Buckets:{MANIFEST_INBOX:"inbox-test"},
    durableObjects:{MANIFEST_STAGE_RUNNER:{className:"ManifestStageRunner",useSQLite:true}},
    bindings:{...bindings,BLOCKTOK_MANIFEST_LOCAL_STAGE:"enabled",MANIFEST_STAGE_INGRESS_KEY:keyA,MANIFEST_STAGE_RUN_KEY:keyB}}]}));
  let mf=start();
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database("MANIFEST_DB");
  for (const migration of ["0001_blocktok_manifest.sql","0002_blocktok_stage_receipt.sql"]){
    const sql=readFileSync(new URL("../migrations/"+migration,import.meta.url),"utf8");
    await db.exec(sql.replace(/^--[^\n]*\n/gm,"").replace(/\n/g," "));
  }
  const bucket=await mf.getR2Bucket("MANIFEST_INBOX");
  return {mf,db,bucket,fixtureSigner, async restart(){ await mf.dispose(); mf=start(); return {db:await mf.getD1Database("MANIFEST_DB"),bucket:await mf.getR2Bucket("MANIFEST_INBOX")}; }};
}

function part(mf,{id=idA,part=1,parts=1,username="fixture_alpha",key=keyA}={}){
  const body=JSON.stringify({schemaVersion:1,policyVersion:1,batchId:id,part,parts,
    records:[{username,discoveredAt:"2026-12-01T00:00:00Z",type:"shop",source:"auto",reasonCode:"fixture_shop"}]});
  return mf.dispatchFetch(intake,{method:"POST",body,headers:{
    "Content-Type":"application/json","X-BlockTok-Part-SHA256":createHash("sha256").update(body).digest("hex"),
    Authorization:"Bearer "+key}});
}
const count=db=>db.prepare("SELECT coalesce(sum(countOfUsernames),0) AS count FROM blocktok_manifest").first("count");

test("private staging entry requires separate keys and holds partial batches",async t=>{
  const {mf,db,bucket}=await fixture(t);
  assert.equal((await part(mf,{key:keyB})).status,401);
  assert.equal((await part(mf,{username:"non_fixture"})).status,400);
  assert.equal((await mf.dispatchFetch(run,{method:"POST",headers:{Authorization:"Bearer "+keyA}})).status,401);
  assert.equal((await part(mf,{parts:2})).status,201);
  assert.equal((await part(mf,{parts:2})).status,200);
  assert.equal((await part(mf,{parts:2,username:"fixture_changed"})).status,409);
  assert.equal(await count(db),0);
  await new Promise(r=>setTimeout(r,15));
  const first=await mf.dispatchFetch(run,{method:"POST",headers:{Authorization:"Bearer "+keyB}});
  assert.equal(first.status,200,await first.clone().text());
  const a=await first.json();
  assert.equal(a.incomplete,1);assert.equal(a.complete,0);
  assert.equal(await count(db),0);
  assert.equal((await part(mf,{part:2,parts:2,username:"fixture_beta"})).status,201);
  const next=await runManifestStage({bucket,db,runId:"next-window",cutoff:Date.now()+1000,
    evidencePolicy:(...args)=>args.join(",")==="1,shop,auto,fixture_shop"});
  assert.equal(next.complete,1);assert.equal(await count(db),2);
  const same=await mf.dispatchFetch(run,{method:"POST",headers:{Authorization:"Bearer "+keyB}});
  assert.equal((await same.json()).complete,0);
  assert.equal(await count(db),2);
});

test("lost R2 marker writes recover from an atomic D1 receipt using real local bindings",async t=>{
  const {mf,db,bucket}=await fixture(t);
  assert.equal((await part(mf)).status,201);
  assert.equal((await part(mf,{id:idB})).status,201); // Same name across sessions.
  const args={db,runId:"recovery-window",cutoff:Date.now()+1000,evidencePolicy:()=>true};
  const interrupt={get:bucket.get.bind(bucket),list:bucket.list.bind(bucket),
    put:async (key,...rest)=>{if(key.includes("/processed/"))throw new Error("fixture marker interruption");return bucket.put(key,...rest);}};
  await assert.rejects(runManifestStage({...args,bucket:interrupt}),/fixture marker interruption/);
  assert.equal(await count(db),1);
  assert.equal((await db.prepare("SELECT count(*) AS n FROM blocktok_manifest_stage_receipt").first()).n,1);
  const resumed=await runManifestStage({...args,bucket});
  assert.equal(resumed.replayed,true);assert.equal(resumed.complete,2);
  assert.equal(await count(db),1);
  assert.equal((await bucket.list({prefix:"blocktok-manifest/stage/processed/"})).objects.length,2);
});

test("an interrupted catalog commit leaves its sealed inputs replayable",async t=>{
  const {mf,db,bucket,restart}=await fixture(t);
  assert.equal((await part(mf)).status,201);
  const session=db.withSession("first-primary");
  const failure={prepare:session.prepare.bind(session),async batch(){throw Error("fixture DB unavailable");}};
  const args={bucket,runId:"commit-window",cutoff:Date.now()+1000,evidencePolicy:()=>true};
  await assert.rejects(runManifestStage({...args,db:failure}),/fixture DB unavailable/);
  assert.equal(await count(db),0);
  assert.equal((await bucket.list({prefix:"blocktok-manifest/stage/processed/"})).objects.length,0);
  const cold=await restart();
  const done=await runManifestStage({...args,db:cold.db,bucket:cold.bucket});
  assert.equal(done.complete,1);assert.equal(await count(cold.db),1);
});

test("one logical upload exceeding 200 parts and 8 MiB survives a cold restart",async t=>{
  const env=await fixture(t);
  const total=201;
  let bytes=0;
  for(let i=1;i<=total;i++) {
    const filler={username:"fixture_repeat",discoveredAt:"2026-12-01T00:00:00Z",type:"shop",source:"auto",reasonCode:"fixture_shop"};
    const unique={...filler,username:"fixture_entry_"+i};
    const conflict={...filler,username:"fixture_conflict",...(i===total?{type:"series",reasonCode:"fixture_series"}:{})};
    const body=JSON.stringify({schemaVersion:1,policyVersion:1,batchId:idA,part:i,parts:total,
      records:[...Array(415).fill(filler),unique,conflict]});
    bytes+=Buffer.byteLength(body);
    const digest=createHash("sha256").update(body).digest("hex");
    await env.bucket.put("blocktok-manifest/inbox/v1/"+idA+"/"+i+".json",body,
      {customMetadata:{digest,parts:String(total)}});
  }
  assert.ok(bytes>8*1024*1024);
  const args={runId:"large-window",cutoff:Date.now()+1000,evidencePolicy:()=>true};
  const first=await runManifestStage({...args,db:env.db,bucket:env.bucket});
  assert.equal(first.status,"pending");assert.equal(first.phase,"prepare");assert.equal(first.spills,1);
  assert.equal(await count(env.db),0);
  const cold=await env.restart();
  const second=await runManifestStage({...args,db:cold.db,bucket:cold.bucket});
  assert.equal(second.spills,2);
  let result=second,steps=2;
  while(result.status==="pending") {
    assert.equal(await count(cold.db),0,"catalog must not expose an incomplete batch");
    assert.ok(++steps<20);
    result=await runManifestStage({...args,db:cold.db,bucket:cold.bucket});
  }
  assert.equal(result.complete,1); assert.equal(result.stats.conflicts,1);
  assert.equal(await count(cold.db),202);
  assert.equal((await runManifestStage({...args,db:cold.db,bucket:cold.bucket})).replayed,true);
  assert.equal(await count(cold.db),202);
});

test("a lost checkpoint reuses identical spill bytes without finishing early",async t=>{
  const {mf,db,bucket}=await fixture(t);
  assert.equal((await part(mf,{parts:2})).status,201);
  assert.equal((await part(mf,{parts:2,part:2,username:"fixture_second"})).status,201);
  const args={db,runId:"checkpoint-window",cutoff:Date.now()+1000,evidencePolicy:()=>true,limits:{sliceParts:1}};
  const interrupt={get:bucket.get.bind(bucket),head:bucket.head.bind(bucket),list:bucket.list.bind(bucket),
    put:async (key,...rest)=>{if(key.endsWith("/checkpoint.json"))throw Error("fixture checkpoint interrupted");return bucket.put(key,...rest);}};
  await assert.rejects(runManifestStage({...args,bucket:interrupt}),/fixture checkpoint interrupted/);
  assert.equal(await count(db),0);
  assert.equal((await runManifestStage({...args,bucket})).spills,1);
  assert.equal((await runManifestStage({...args,bucket})).complete,1);
  assert.equal(await count(db),2);
});

test("private run-now admits one slice and the local alarm finishes it",async t=>{
  const {mf,db,bucket}=await fixture(t);
  for(let i=1;i<=33;i++) {
    const body=JSON.stringify({schemaVersion:1,policyVersion:1,batchId:idA,part:i,parts:33,
      records:[{username:"fixture_alarm_"+i,discoveredAt:"2026-12-01T00:00:00Z",type:"shop",source:"auto",reasonCode:"fixture_shop"}]});
    await bucket.put("blocktok-manifest/inbox/v1/"+idA+"/"+i+".json",body,
      {customMetadata:{digest:createHash("sha256").update(body).digest("hex"),parts:"33"}});
  }
  const response=await mf.dispatchFetch(run,{method:"POST",headers:{Authorization:"Bearer "+keyB}});
  assert.equal(response.status,202,await response.clone().text());
  assert.equal((await response.json()).phase,"prepare");
  assert.equal(await count(db),0);
  for(let n=0;n<80 && await count(db)===0;n++) await new Promise(r=>setTimeout(r,125));
  assert.equal(await count(db),33);
});

test("approved version gets a signed policy and a short-lived upload capability",async t=>{
  const {mf,db,fixtureSigner}=await fixture(t);
  const policyUrl=origin+"/api/blocktok/v1/policy?version=1.3.4&preview=0";
  const protectedHeaders={Authorization:"Bearer "+keyIssuer};
  assert.equal((await mf.dispatchFetch(policyUrl)).status,401);
  assert.equal((await mf.dispatchFetch(policyUrl,{headers:{Authorization:"Bearer "+keyA}})).status,401);
  assert.equal((await mf.dispatchFetch(policyUrl.replace("1.3.4","1.3.5"),{headers:protectedHeaders})).status,403);
  const res=await mf.dispatchFetch(policyUrl,{headers:protectedHeaders});
  assert.equal(res.status,200,await res.clone().text());
  assert.equal(res.headers.get("Cache-Control"),"no-store");
  const wrapper=await res.json();
  assert.equal(wrapper.schema,1);assert.equal(wrapper.version,"1.3.4");assert.equal(wrapper.preview,0);
  const raw=Buffer.from(wrapper.manifestPolicy.payload,"base64");
  const signature=Buffer.from(wrapper.manifestPolicy.signature,"base64");
  const publicKey=createPublicKey({key:fixtureSigner.publicKey,format:"jwk"});
  assert.ok(verify("sha256",Buffer.concat([Buffer.from("BlockTok manifest policy v1\n"),raw]),publicKey,signature));
  assert.equal(verify("sha256",Buffer.concat([Buffer.from("other context\n"),raw]),publicKey,signature),false);
  const policy=JSON.parse(raw);
  assert.equal(policy.receiver,"https://apps.itschase.workers.dev/api/blocktok/v1/manifest/parts");
  assert.equal(policy.expiresAt-policy.issuedAt,300);
  const request=new Request(policy.receiver,{headers:{Authorization:"Bearer "+policy.capability}});
  assert.ok(await verifyStageManifestCapability(request,fixtureSigner.bindings,policy.expiresAt-1));
  assert.equal(await verifyStageManifestCapability(request,fixtureSigner.bindings,policy.expiresAt),false);
  const body=JSON.stringify({schemaVersion:1,policyVersion:1,batchId:idA,part:1,parts:1,
    records:[{username:"fixture_signed",type:"series",source:"auto",reasonCode:"native_series_binding",discoveredAt:"2026-12-01T00:00:00Z"}]});
  const digest=createHash("sha256").update(body).digest("hex");
  const send=token=>mf.dispatchFetch(policy.receiver,{method:"POST",body,headers:{
    Authorization:"Bearer "+token,"Content-Type":"application/json","X-BlockTok-Part-SHA256":digest}});
  assert.equal((await send(keyIssuer)).status,401);
  assert.equal((await send(policy.capability.replace(/\.[A-Za-z0-9_-]+$/,"."+"a".repeat(43)))).status,401);
  const first=await send(policy.capability);const retry=await send(policy.capability);
  assert.equal(first.status,201,first.status===201?undefined:await first.text());assert.equal(retry.status,200);
  assert.deepEqual(await first.json(),await retry.json());
  assert.equal(await count(db),0,"policy upload never writes D1");
  await new Promise(r=>setTimeout(r,15));
  const processed=await mf.dispatchFetch(run,{method:"POST",headers:{Authorization:"Bearer "+keyB}});
  assert.equal(processed.status,200,await processed.clone().text());
  assert.equal(await count(db),1);
});
