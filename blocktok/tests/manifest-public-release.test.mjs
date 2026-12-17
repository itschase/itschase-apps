import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import {randomBytes,createHash} from "node:crypto";
import {issueStageManifestPolicy} from "../runtime/manifest-stage-policy.mjs";

// Keep the exact HTTP handling, and use isolated fake rate-limit/R2 bindings.
// DurableObject is not constructed by any public intake path in this test.
const path=new URL("../runtime/manifest-stage-worker.mjs",import.meta.url);
const source=readFileSync(path,"utf8").replace('import { DurableObject } from "cloudflare:workers";','class DurableObject {}')
  .replace(/from "(\.\/[^"]+)"/g,(_,relative)=>'from '+JSON.stringify(new URL(relative,path).href));
const {default:worker}=await import("data:text/javascript;base64,"+Buffer.from(source).toString("base64"));
const origin="https://apps.itschase.workers.dev";
const policy=origin+"/api/blocktok/v1/policy?version=1.3.5&preview=286";
const parts=origin+"/api/blocktok/v1/manifest/parts";
const sourceHeader={"X-BlockTok-Pilot-Source":"192.0.2.10"};
const key=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
const jwk=JSON.stringify(await crypto.subtle.exportKey("jwk",key.privateKey));
const makeEnv=()=>({
  BLOCKTOK_MANIFEST_HOSTED_PILOT:"enabled",
  BLOCKTOK_MANIFEST_PUBLIC_RELEASE:"enabled",
  MANIFEST_STAGE_CLIENT_VERSION:"1.3.5",MANIFEST_STAGE_CLIENT_PREVIEW:"286",
  MANIFEST_STAGE_SIGNING_JWK:jwk,MANIFEST_STAGE_CAPABILITY_KEY:randomBytes(32).toString("base64url"),
  MANIFEST_POLICY_RATE:{limit:async({key})=>{assert.equal(key,sourceHeader["X-BlockTok-Pilot-Source"]);return {success:true};}},
  MANIFEST_PARTS_RATE:{limit:async()=>({success:true})}
});
test("exact release outside the owner network gets a short-lived grant; unknown builds, missing address, and closed gate do not",async()=>{
  const env=makeEnv();
  assert.equal((await worker.fetch(new Request(policy),env)).status,503);
  assert.equal((await worker.fetch(new Request(policy.replace("286","0"),{headers:sourceHeader}),env)).status,403);
  assert.equal((await worker.fetch(new Request(policy,{headers:sourceHeader}),{...env,BLOCKTOK_MANIFEST_PUBLIC_RELEASE:"off"})).status,404);
  const r=await worker.fetch(new Request(policy,{headers:sourceHeader}),env);
  assert.equal(r.status,200);
  assert.equal(r.headers.get("Cache-Control"),"no-store");
  const w=(await r.json()).manifestPolicy;
  const value=JSON.parse(Buffer.from(w.payload,"base64").toString());
  assert.equal(value.preview,286);
  assert.equal(value.enabled,true);
  assert.equal(value.expiresAt-value.issuedAt,300);
  assert.equal(value.receiver,parts);
});
test("throttles without writing R2 and rejects missing and previous-scope grants",async()=>{
  const env=makeEnv();
  const body=JSON.stringify({schemaVersion:1,policyVersion:1,batchId:"11111111-1111-4111-8111-111111111111",part:1,parts:1,records:[{
    username:"release_fixture",type:"shop",source:"auto",reasonCode:"native_shop_binding",discoveredAt:new Date().toISOString()
  }]});
  const req=cap=>new Request(parts,{method:"POST",body,headers:{...sourceHeader,"Content-Type":"application/json",
    "X-BlockTok-Part-SHA256":createHash("sha256").update(body).digest("hex"),...(cap?{Authorization:"Bearer "+cap}:{})}});
  const cap=async scope=>{
    const p=await issueStageManifestPolicy(env,"1.3.5","286",Math.floor(Date.now()/1000),scope);
    return JSON.parse(Buffer.from(p.manifestPolicy.payload,"base64").toString()).capability;
  };
  assert.equal((await worker.fetch(req(),env)).status,401);
  assert.equal((await worker.fetch(req(await cap("owner-pilot")),env)).status,401);
  const release=await cap("public-release");
  env.MANIFEST_PARTS_RATE={limit:async()=>({success:false})};
  const r=await worker.fetch(req(release),env);
  assert.equal(r.status,429);
  assert.equal(r.headers.get("Retry-After"),"60");
  let writes=0;
  env.MANIFEST_PARTS_RATE={limit:async()=>({success:true})};
  env.MANIFEST_INBOX={put:async()=>{writes++;return {etag:"fixture"};}};
  const ok=await worker.fetch(req(release),env);
  assert.equal(ok.status,201,await ok.clone().text());
  assert.equal(writes,1);
});
