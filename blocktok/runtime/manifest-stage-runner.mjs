// Isolated staging runner. See BlockTok docs, sections 4–6.
import { processManifestRecords, manifestRecordAccumulator } from "./manifest.mjs";

export const INBOX = "blocktok-manifest/inbox/v1/";
const RUNS = "blocktok-manifest/stage/runs/";
export const DONE = "blocktok-manifest/stage/processed/";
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

export async function loadOrSealSnapshot(bucket,runId,cutoff,{maxListings=20_000}={}) {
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
  let incomplete=0, conflicted=0, deferred=0;
  const selected=[];
  for (const b of [...batches.values()].sort((a,b)=>a.firstUpload-b.firstUpload || a.id.localeCompare(b.id))) {
    b.parts.sort((a,b)=>a.part-b.part);
    if (b.conflict) {conflicted++;continue;}
    if (b.parts.length!==b.total || b.parts.some((p,i)=>p.part!==i+1)) {incomplete++;continue;}
    selected.push(b);
  }
  const snapshot={runId,cutoff,incomplete,conflicted,deferred,batches:selected};
  if (await bucket.put(key,JSON.stringify(snapshot),{onlyIf:condition()})) return snapshot;
  const winner=await bucket.get(key);
  if (!winner) throw new Error("Snapshot not durable");
  return winner.json();
}

async function readPart(bucket,batch,part,previousPolicy,evidencePolicy,accumulator,requireFixture) {
  const obj=await bucket.get(part.key);
  if (!obj || obj.size!==part.size) throw new Error("Missing sealed part");
  const bytes=new Uint8Array(await obj.arrayBuffer());
  if (await digestOf(bytes)!==part.digest) throw new Error("Sealed part changed");
  const doc=JSON.parse(decode.decode(bytes));
  if (doc.schemaVersion!==1 || doc.batchId!==batch.id || doc.part!==part.part || doc.parts!==batch.total ||
      !Array.isArray(doc.records) || !doc.records.length ||
      (previousPolicy!==null && doc.policyVersion!==previousPolicy)) throw new Error("Invalid sealed batch");
  for (const item of doc.records) {
    if (Object.keys(item??{}).sort().join(",")!=="discoveredAt,reasonCode,source,type,username" ||
        !["auto","manual"].includes(item.source) || (requireFixture&&!/^fixture_[a-z0-9_]+$/.test(item.username)) ||
        evidencePolicy(doc.policyVersion,item.type,item.source,item.reasonCode)!==true || !accumulator.add(item))
      throw new Error("Sealed record no longer valid");
  }
  return {policy:doc.policyVersion, records:doc.records.length};
}

const encoder=new TextEncoder();
const spillKey=(runId,n)=>RUNS+runId+"/spill/"+n+".json";

async function saveSpill(bucket,key,body) {
  const bytes=encoder.encode(JSON.stringify(body));
  const digest=await digestOf(bytes);
  if (!await bucket.put(key,bytes,{onlyIf:condition(),sha256:digest,customMetadata:{digest}})) {
    const old=await bucket.head(key);
    if (old?.customMetadata?.digest!==digest) throw new Error("Spill disagrees with replay");
  }
}

async function readSpill(bucket,key) {
  const obj=await bucket.get(key);
  if (!obj || obj.size>12*1024*1024) throw new Error("Missing or oversized spill");
  const bytes=new Uint8Array(await obj.arrayBuffer());
  if (await digestOf(bytes)!==obj.customMetadata?.digest) throw new Error("Corrupt spill");
  return JSON.parse(decode.decode(bytes));
}

function pending(snapshot,phase,details={}) {
  return {status:"pending",phase,complete:0,incomplete:snapshot.incomplete,
    conflicted:snapshot.conflicted,deferred:snapshot.deferred,...details};
}

export async function runManifestStage({bucket,db,runId,cutoff,evidencePolicy,requireFixture=true,
  limits:{sliceParts=32,sliceBytes=2*1024*1024,finalUnique=300_000,markersPerStep=64}={}}) {
  if (!Number.isSafeInteger(sliceParts) || sliceParts<1 || sliceParts>32 ||
      !Number.isSafeInteger(sliceBytes) || sliceBytes<1 || sliceBytes>2*1024*1024 ||
      !Number.isSafeInteger(finalUnique) || finalUnique<1 || finalUnique>300_000 ||
      !Number.isSafeInteger(markersPerStep) || markersPerStep<1 || markersPerStep>64)
    throw new Error("Invalid runner limits");
  const snapshot=await loadOrSealSnapshot(bucket,runId,cutoff);
  if (!snapshot.batches.length) return {complete:0,incomplete:snapshot.incomplete,conflicted:snapshot.conflicted,deferred:snapshot.deferred};
  const cpKey=RUNS+runId+"/checkpoint.json";
  let saved=await bucket.get(cpKey);
  let state=saved ? await saved.json() : {batch:0,part:0,policy:null,spills:0,marked:0,receivedRecords:0};
  const checkpoint=async next=>{
    const onlyIf=saved?new Headers({"If-Match":saved.httpEtag}):condition();
    const stored=await bucket.put(cpKey,JSON.stringify(next),{onlyIf});
    if (!stored) throw new Error("Checkpoint superseded");
    saved=stored;
    state=next;
  };
  const source=typeof db.withSession==="function"?db.withSession("first-primary"):db;
  const existing=await source.prepare("SELECT stats FROM blocktok_manifest_stage_receipt WHERE run_id = ?").bind(runId).first();
  let stats;
  if (existing) stats=JSON.parse(existing.stats);
  else {
    if (state.batch<snapshot.batches.length) {
      const next={...state}, accumulated=manifestRecordAccumulator();
      let parts=0,bytes=0;
      while (next.batch<snapshot.batches.length) {
        const batch=snapshot.batches[next.batch], part=batch.parts[next.part];
        if (parts>=sliceParts || bytes+part.size>sliceBytes) break;
        const inspected=await readPart(bucket,batch,part,next.policy,evidencePolicy,accumulated,requireFixture);
        next.policy=inspected.policy;
        if(Number.isSafeInteger(next.receivedRecords)) next.receivedRecords+=inspected.records;
        next.part++;parts++;bytes+=part.size;
        if (next.part===batch.parts.length) {next.batch++;next.part=0;next.policy=null;}
      }
      if (!parts) throw new Error("Part exceeds the configured slice size");
      if (next.spills>=512) throw new Error("Pilot spill count exceeded");
      await saveSpill(bucket,spillKey(runId,next.spills),accumulated.compact());
      next.spills++;
      await checkpoint(next);
      if (next.batch<snapshot.batches.length)
        return pending(snapshot,"prepare",{completedBatches:next.batch,spills:next.spills});
    }
    // This final reduction uses only compact, verified observations. No raw
    // uploads are re-read, and writes wait until every part has been verified.
    const merged=manifestRecordAccumulator(finalUnique);
    for(let i=0;i<state.spills;i++) {
      const compact=await readSpill(bucket,spillKey(runId,i));
      for(const row of compact) merged.merge(...row);
    }
    stats=await processManifestRecords(source,[],{runId,prepared:{...merged.finish(),receivedRecords:state.receivedRecords}});
  }
  const until=Math.min(state.marked+markersPerStep,snapshot.batches.length);
  for(let n=state.marked;n<until;n++) {
    await bucket.put(DONE+snapshot.batches[n].id,runId,{onlyIf:condition()});
  }
  if (until>state.marked) await checkpoint({...state,marked:until});
  if (until<snapshot.batches.length) return pending(snapshot,"finalize",{marked:until});
  return {complete:snapshot.batches.length,incomplete:snapshot.incomplete,
    conflicted:snapshot.conflicted,deferred:snapshot.deferred,replayed:!!existing,stats};
}
