// Private intake building block. Do not mount until server-side authentication,
// evidence policy, privacy disclosure, and storage retention are configured.
import { prepareManifestRecords } from "./manifest.mjs";

const reply = (body, status) => Response.json(body, {status, headers:{"Cache-Control":"no-store"}});
const exactKeys = (v, names) => v && typeof v === "object" && !Array.isArray(v) &&
  Object.keys(v).length === names.length && names.every(n=>Object.hasOwn(v,n));
const encoder = new TextDecoder("utf-8",{fatal:true});

async function boundedBody(body, max) {
  if (!body) throw new TypeError("missing");
  const reader=body.getReader(), chunks=[];
  let total=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      total+=value.byteLength;
      if (total > max) { await reader.cancel().catch(()=>{}); return null; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes=new Uint8Array(total);
  let i=0;
  for (const chunk of chunks) { bytes.set(chunk,i); i+=chunk.byteLength; }
  return bytes;
}

export async function receiveManifestPart(request,{bucket, authorize, evidencePolicy, isSynthetic=false, maxBytes=256*1024}={}) {
  if (request.method!=="POST") return reply({error:"method_not_allowed"},405);
  if (!bucket || typeof authorize!=="function" || typeof evidencePolicy!=="function" ||
      !Number.isSafeInteger(maxBytes) || maxBytes<1 || maxBytes>1024*1024)
    return reply({error:"unavailable"},503);
  try {
    if (await authorize(request)!==true) return reply({error:"unauthorized"},401);
  } catch { return reply({error:"unavailable"},503); }
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")
    return reply({error:"invalid_media_type"},415);
  const digest=request.headers.get("X-BlockTok-Part-SHA256");
  if (!digest || !/^[0-9a-f]{64}$/.test(digest)) return reply({error:"invalid_digest"},400);
  let bytes, envelope;
  try {
    if (Number(request.headers.get("content-length"))>maxBytes) return reply({error:"part_too_large"},413);
    bytes=await boundedBody(request.body,maxBytes);
    if (!bytes) return reply({error:"part_too_large"},413);
    const actual=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),x=>x.toString(16).padStart(2,"0")).join("");
    if (actual!==digest) return reply({error:"digest_mismatch"},400);
    envelope=JSON.parse(encoder.decode(bytes));
  } catch { return reply({error:"invalid_body"},400); }
  if (!exactKeys(envelope,["schemaVersion","policyVersion","batchId","part","parts","records"]) ||
      envelope.schemaVersion!==1 || !Number.isSafeInteger(envelope.policyVersion) || envelope.policyVersion<1 ||
      typeof envelope.batchId!=="string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(envelope.batchId) ||
      !Number.isSafeInteger(envelope.parts) || !Number.isSafeInteger(envelope.part) ||
      envelope.part<1 || envelope.parts<envelope.part ||
      !Array.isArray(envelope.records) || !envelope.records.length)
    return reply({error:"invalid_envelope"},400);
  try {
    const counts={shop:0,series:0};
    for (const row of envelope.records) {
      if (!exactKeys(row,["username","type","discoveredAt","source","reasonCode"]) ||
          !["auto","manual"].includes(row.source) || typeof row.reasonCode!=="string" ||
          prepareManifestRecords([row]).invalid || (isSynthetic && !/^fixture_[a-z0-9_]+$/.test(row.username)) ||
          evidencePolicy(envelope.policyVersion,row.type,row.source,row.reasonCode)!==true)
        return reply({error:"invalid_record"},400);
      counts[row.type]++;
    }
    const key="blocktok-manifest/inbox/v1/"+envelope.batchId+"/"+envelope.part+".json";
    const put=await bucket.put(key,bytes,{onlyIf:new Headers({"If-None-Match":"*"}),
      sha256:digest,httpMetadata:{contentType:"application/json"},customMetadata:{digest,parts:String(envelope.parts),shop:String(counts.shop),series:String(counts.series)}});
    if (!put) {
      const old=await bucket.head(key);
      if (!old) return reply({error:"unavailable"},503);
      if (old.customMetadata?.digest!==digest) return reply({error:"part_conflict"},409);
    }
    return reply({stored:true,batchId:envelope.batchId,part:envelope.part,digest},put?201:200);
  } catch { return reply({error:"unavailable"},503); }
}
