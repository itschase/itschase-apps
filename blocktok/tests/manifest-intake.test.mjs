import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {receiveManifestPart} from "../runtime/manifest-intake.mjs";

const valid={schemaVersion:1,policyVersion:1,batchId:"12345678-1234-4123-8123-123456789abc",part:1,parts:1,
  records:[{username:"demo",type:"shop",source:"auto",reasonCode:"example",discoveredAt:"2026-12-01T00:00:00Z"}]};
function request(data=valid,digest) {
  const body=JSON.stringify(data);
  return new Request("https://test.invalid/private",{method:"POST",body,headers:{"Content-Type":"application/json",
    "X-BlockTok-Part-SHA256":digest??createHash("sha256").update(body).digest("hex")}});
}
function store() {
  const map=new Map();
  return {map, opts:{authorize:()=>true, evidencePolicy:(v,t,s,r)=>v===1&&t==="shop"&&s==="auto"&&r==="example",bucket:{
    async put(key,bytes,opts) {
      assert.equal(opts.onlyIf.get("If-None-Match"),"*");
      if (map.has(key)) return null;
      const o={bytes,...opts};map.set(key,o);return o;
    },
    async head(key){return map.get(key);}
  }}};
}
test("does not touch storage unless configured and authenticated",async()=>{
  const {opts,map}=store();
  assert.equal((await receiveManifestPart(request())).status,503);
  assert.equal((await receiveManifestPart(request(),{...opts,authorize:()=>false})).status,401);
  assert.equal(map.size,0);
});
test("acknowledges exact durable bytes, retries idempotently and rejects conflict",async()=>{
  const {opts,map}=store();
  const first=await receiveManifestPart(request(),opts);
  const second=await receiveManifestPart(request(),opts);
  assert.equal(first.status,201);assert.equal(second.status,200);
  assert.deepEqual(await first.json(),await second.json());assert.equal(map.size,1);
  const changed={...valid,records:[{...valid.records[0],username:"other"}]};
  assert.equal((await receiveManifestPart(request(changed),opts)).status,409);
  assert.equal(new TextDecoder().decode([...map.values()][0].bytes),JSON.stringify(valid));
});
test("refuses corrupt, oversized, or unexpected data and sends no receipt on storage failure",async()=>{
  const {opts,map}=store();
  assert.equal((await receiveManifestPart(request(valid,"a".repeat(64)),opts)).status,400);
  assert.equal((await receiveManifestPart(request(),{...opts,maxBytes:128})).status,413);
  assert.equal((await receiveManifestPart(request({...valid,records:[{...valid.records[0],reporter:"no"}]}),opts)).status,400);
  assert.equal((await receiveManifestPart(request(),{...opts,bucket:{async put(){throw Error("offline");}}})).status,503);
  assert.equal(map.size,0);
});
