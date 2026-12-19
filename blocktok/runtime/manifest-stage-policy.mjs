// Private synthetic staging only. No signer or grant route is imported by Apps production.
const enc=new TextEncoder();
const dec=new TextDecoder("utf-8",{fatal:true});
const audience="blocktok-manifest-synthetic-stage/v1";
export const STAGE_RECEIVER="https://apps.itschase.workers.dev/api/blocktok/v1/manifest/parts";
const context="BlockTok manifest policy v1\n";
const ttl=300;
const base64=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes)));
const b64url=bytes=>base64(bytes).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
function unbase64(value) {
  return Uint8Array.from(atob(value.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));
}

// Web Crypto returns IEEE P1363 r||s; Apple's Security framework expects
// two positive DER INTEGER values in a DER SEQUENCE for this algorithm.
export function p256SignatureToDER(raw) {
  const bytes=new Uint8Array(raw);
  if (bytes.length!==64) throw new Error("Invalid ECDSA signature size");
  const integers=[bytes.subarray(0,32),bytes.subarray(32)].map(part=>{
    let start=0;
    while(start<part.length-1&&part[start]===0) start++;
    const number=part.subarray(start);
    return number[0]&0x80 ? [2,number.length+1,0,...number] : [2,number.length,...number];
  });
  return Uint8Array.from([0x30,integers[0].length+integers[1].length,...integers[0],...integers[1]]);
}
function clientTuple(version,preview){
  if(typeof version!=="string"||!/^1\.(0|[1-9][0-9]{0,7})\.(0|[1-9][0-9]{0,7})$/.test(version)||
      typeof preview!=="string"||!/^(0|[1-9][0-9]{0,7})$/.test(preview)) return null;
  return {version,preview:Number(preview)};
}
export function stageManifestClient(env,version,preview){
  const primary=clientTuple(env.MANIFEST_STAGE_CLIENT_VERSION,env.MANIFEST_STAGE_CLIENT_PREVIEW);
  if(!primary) return null;
  const next=clientTuple(env.MANIFEST_STAGE_ADDITIONAL_CLIENT_VERSION,env.MANIFEST_STAGE_ADDITIONAL_CLIENT_PREVIEW);
  return [primary,next].find(tuple=>tuple && tuple.version===version && String(tuple.preview)===preview)??null;
}
function signerConfigured(env){
  return typeof env.MANIFEST_STAGE_SIGNING_JWK==="string" &&
    typeof env.MANIFEST_STAGE_CAPABILITY_KEY==="string" && /^[A-Za-z0-9_-]{43}$/.test(env.MANIFEST_STAGE_CAPABILITY_KEY);
}
const hmac=env=>crypto.subtle.importKey("raw",unbase64(env.MANIFEST_STAGE_CAPABILITY_KEY),
  {name:"HMAC",hash:"SHA-256"},false,["sign","verify"]);

export async function issueStageManifestPolicy(env,version,preview,now=Math.floor(Date.now()/1000), pilotScope=null) {
  const expected=stageManifestClient(env,version,preview);
  if(!expected || !signerConfigured(env)) return null;
  const grant={aud:audience,v:version,b:expected.preview,iat:now,exp:now+ttl,nonce:crypto.randomUUID(),scope:pilotScope};
  const claims=b64url(enc.encode(JSON.stringify(grant)));
  const mac=await crypto.subtle.sign("HMAC",await hmac(env),enc.encode(claims));
  const policy={version,preview:expected.preview,schemaVersion:1,policyVersion:1,receiver:STAGE_RECEIVER,
    issuedAt:now,expiresAt:now+ttl,enabled:true,capability:claims+"."+b64url(mac)};
  const json=JSON.stringify(policy);
  const privateKey=await crypto.subtle.importKey("jwk",JSON.parse(env.MANIFEST_STAGE_SIGNING_JWK),
    {name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const p1363=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},privateKey,enc.encode(context+json));
  return {schema:1,version,preview:expected.preview,manifestPolicy:{
    payload:base64(enc.encode(json)),signature:base64(p256SignatureToDER(p1363))}};
}

export async function verifyStageManifestCapability(request,env,now=Math.floor(Date.now()/1000), pilotScope=null) {
  const header=request.headers.get("Authorization")??"";
  if(!signerConfigured(env)||header.length>768||!header.startsWith("Bearer "))return false;
  const match=/^([A-Za-z0-9_-]{1,600})\.([A-Za-z0-9_-]{43})$/.exec(header.slice(7));
  if(!match)return false;
  try {
    if(!await crypto.subtle.verify("HMAC",await hmac(env),unbase64(match[2]),enc.encode(match[1])))return false;
    const c=JSON.parse(dec.decode(unbase64(match[1])));
    return c.aud===audience&&Number.isSafeInteger(c.b)&&!!stageManifestClient(env,c.v,String(c.b))&&
      Number.isSafeInteger(c.iat)&&Number.isSafeInteger(c.exp)&&c.exp-c.iat===ttl&&
      c.iat<=now&&now<c.exp&&c.scope===pilotScope;
  }catch{return false;}
}
