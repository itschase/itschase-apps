// Isolated staging runner. See BlockTok docs, sections 4–6.
import { processManifestRecords, prepareManifestRecords } from "./manifest.mjs";

export const INBOX = "blocktok-manifest/inbox/v1/";
const RUNS = "blocktok-manifest/stage/runs/";
const DONE = "blocktok-manifest/stage/processed/";
const condition = () => new Headers({"If-None-Match":"*"});
const uuidPart = /^[0-9a-f-]{36}\/[1-9][0-9]*\.json$/;
const hex = /^[0-9a-f]{64}$/;
const decode = new TextDecoder("utf-8",{fatal:true});
const digestOf = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
  x=>x.toString(16).padStart(2,"0")).join("");

async function* list(bucket,prefix) {
  let cursor;
  do {
    const page=await bucket.list({prefix,cursor,limit:500,include:["customMetadata"]});
    yield* page.objects;
    if (!page.truncated) return;
    if (!page.cursor || page.cursor===cursor) throw new Error("Invalid listing cursor");
    cursor=page.cursor;
  } while (true);
}

export async function loadOrSealSnapshot(bucket,runId,cutoff,{maxBytes=8*1024*1024,maxParts=200,maxListings=20_000}={}) {
  const key=RUNS+runId+".json";
  const previous=await bucket.get(key);
  if (previous) return previous.json();
  const processed=new Set();
  let listed=0;
  for await (const obj of list(bucket,DONE)) {
    if (++listed>maxListings) throw new Error("Pilot listing budget exceeded");
    processed.add(obj.key.slice(DONE.length));
  }
  const batches=new Map();
  for await (const obj of list(bucket,INBOX)) {
    if (++listed>maxListings) throw new Error("Pilot listing budget exceeded");
    if (obj.uploaded.getTime()>=cutoff) continue;
    const suffix=obj.key.slice(INBOX.length);
    if (!uuidPart.test(suffix)) throw new Error("Unexpected inbox key");
    const [id,file]=suffix.split("/");
    if (processed.has(id)) continue;
    const part=Number(file.slice(0,-5)), total=Number(obj.customMetadata?.parts), digest=obj.customMetadata?.digest;
    if (!Number.isSafeInteger(part) || !Number.isSafeInteger(total) || part>total || !hex.test(digest) ||
        !Number.isSafeInteger(obj.size) || obj.size<1 || obj.size>256*1024)
      throw new Error("Invalid inbox metadata");
    if (!batches.has(id)) batches.set(id,{id,total,parts:[], firstUpload:obj.uploaded.getTime()});
    const item=batches.get(id);
    item.firstUpload=Math.min(item.firstUpload,obj.uploaded.getTime());
    if (item.total!==total) item.conflict=true;
    item.parts.push({key:obj.key,part,digest,size:obj.size});
  }
  let incomplete=0, conflicted=0, deferred=0, bytes=0, parts=0;
  const selected=[];
  for (const b of [...batches.values()].sort((a,b)=>a.firstUpload-b.firstUpload || a.id.localeCompare(b.id))) {
    b.parts.sort((a,b)=>a.part-b.part);
    if (b.conflict) {conflicted++;continue;}
    if (b.parts.length!==b.total || b.parts.some((p,i)=>p.part!==i+1)) {incomplete++;continue;}
    const size=b.parts.reduce((n,p)=>n+p.size,0);
    if (parts+b.parts.length>maxParts || bytes+size>maxBytes) {deferred++;continue;}
    parts+=b.parts.length;bytes+=size;selected.push(b);
  }
  const snapshot={runId,cutoff,incomplete,conflicted,deferred,batches:selected};
  if (await bucket.put(key,JSON.stringify(snapshot),{onlyIf:condition()})) return snapshot;
  const winner=await bucket.get(key);
  if (!winner) throw new Error("Snapshot not durable");
  return winner.json();
}

async function* recordsFor(bucket,snapshot,evidencePolicy) {
  for (const batch of snapshot.batches) {
    let policy;
    for (const part of batch.parts) {
      const obj=await bucket.get(part.key);
      if (!obj || obj.size!==part.size) throw new Error("Missing sealed part");
      const bytes=new Uint8Array(await obj.arrayBuffer());
      if (await digestOf(bytes)!==part.digest) throw new Error("Sealed part changed");
      const doc=JSON.parse(decode.decode(bytes));
      if (doc.schemaVersion!==1 || doc.batchId!==batch.id || doc.part!==part.part || doc.parts!==batch.total ||
          !Array.isArray(doc.records) || !doc.records.length || (policy!==undefined && doc.policyVersion!==policy))
        throw new Error("Invalid sealed batch");
      policy=doc.policyVersion;
      for (const item of doc.records) {
        if (Object.keys(item??{}).sort().join(",")!=="discoveredAt,reasonCode,source,type,username" ||
            !["auto","manual"].includes(item.source) || prepareManifestRecords([item]).invalid || !/^fixture_[a-z0-9_]+$/.test(item.username) ||
            evidencePolicy(policy,item.type,item.source,item.reasonCode)!==true)
          throw new Error("Sealed record no longer valid");
        yield item;
      }
    }
  }
}

export async function runManifestStage({bucket,db,runId,cutoff,evidencePolicy}) {
  const snapshot=await loadOrSealSnapshot(bucket,runId,cutoff);
  if (!snapshot.batches.length) return {complete:0,incomplete:snapshot.incomplete,conflicted:snapshot.conflicted,deferred:snapshot.deferred};
  const source=typeof db.withSession==="function"?db.withSession("first-primary"):db;
  const existing=await source.prepare("SELECT stats FROM blocktok_manifest_stage_receipt WHERE run_id = ?").bind(runId).first();
  let stats;
  if (existing) stats=JSON.parse(existing.stats);
  else {
    const records=[];
    for await (const row of recordsFor(bucket,snapshot,evidencePolicy)) records.push(row);
    stats=await processManifestRecords(source,records,{runId});
  }
  // Do not delete inbox bytes. If any marker write is interrupted, the atomic
  // D1 receipt above skips reprocessing when the same sealed run restarts.
  for (const b of snapshot.batches) {
    await bucket.put(DONE+b.id,runId,{onlyIf:condition()});
  }
  return {complete:snapshot.batches.length,incomplete:snapshot.incomplete,
    conflicted:snapshot.conflicted,deferred:snapshot.deferred,replayed:!!existing,stats};
}
