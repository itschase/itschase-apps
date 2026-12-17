import { INBOX, DONE } from "./manifest-stage-runner.mjs";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const partNumber = /^[1-9]\d{0,15}$/;
const MAX_BYTES = 256 * 1024;
const safe = {"Cache-Control":"private, no-store", "X-Content-Type-Options":"nosniff"};
const json = (data,status=200) => Response.json(data,{status,headers:safe});

function metadata(o) {
  const m = o.customMetadata;
  if (!m || !/^\d+$/.test(m.shop ?? "") || !/^\d+$/.test(m.series ?? "")) return null;
  const shop = Number(m.shop), series = Number(m.series);
  return Number.isSafeInteger(shop+series) && shop+series>0 && shop+series<=MAX_BYTES ? {shop,series} : null;
}

async function counts(bucket, object) {
  const stored = metadata(object);
  if (stored) return stored;
  if (object.size < 1 || object.size > MAX_BYTES) return null;
  const data = await bucket.get(object.key);
  if (!data || data.size !== object.size || data.etag !== object.etag) return null;
  try {
    const {records} = await data.json();
    if (!Array.isArray(records) || !records.length) return null;
    const result = {shop:0,series:0};
    for (const row of records) {
      if (!row || (row.type!=="shop" && row.type!=="series")) return null;
      result[row.type]++;
    }
    return result;
  } catch { return null; }
}
const prefixFor = id => INBOX + id + "/";
const partsFor = (bucket,id,limit,cursor) => bucket.list({prefix:prefixFor(id),limit,cursor,include:["customMetadata"]});

async function summarize(bucket,id) {
  const [page, done] = await Promise.all([
    partsFor(bucket,id,128),
    bucket.head(DONE+id)
  ]);
  let legacyRemaining = 4;
  const entries = await Promise.all(page.objects.map(o => metadata(o) ?? (legacyRemaining-- > 0 ? counts(bucket,o) : null)));
  let shop = 0, series = 0;
  for (const c of entries) { if (c) {shop += c.shop; series += c.series;} }
  const parts = page.objects.map(o => ({
    part: Number(o.key.slice(prefixFor(id).length,-5)), total:Number(o.customMetadata?.parts)
  }));
  const expected = parts[0]?.total;
  const consistent = Number.isSafeInteger(expected) && expected>0 && parts.every(p=>p.total===expected
    && Number.isSafeInteger(p.part) && p.part>=1 && p.part<=expected);
  const complete = !page.truncated && consistent && parts.length===expected;
  return {id, receivedAt:page.objects.length?new Date(Math.min(...page.objects.map(o=>o.uploaded.getTime()))).toISOString():null,
    receivedParts:parts.length, expectedParts:consistent?expected:null, moreParts:page.truncated,
    shop, series, countsComplete:!page.truncated && entries.every(Boolean),
    state:done?"cataloged":page.truncated?"unverified":complete?"awaiting_catalog":"incomplete"};
}

export async function manifestInbox(request,bucket) {
  if (request.method !== "GET") return json({error:"not_found"},404);
  if (!bucket) return json({error:"intake_unavailable"},503);
  const {searchParams:q} = new URL(request.url);
  if ([...q.keys()].some(k=>!["id","part","view","cursor"].includes(k) || q.getAll(k).length!==1))
    return json({error:"invalid_request"},400);
  const id = q.get("id"), part=q.get("part"), view=q.get("view"), cursor=q.get("cursor") ?? undefined;
  if ((id!==null && !uuid.test(id)) || (cursor!==undefined && (cursor.length>2048 || !cursor.length)) ||
    (part!==null && (!id || !partNumber.test(part) || !Number.isSafeInteger(Number(part)) || !["raw","records"].includes(view))) ||
    (part===null && view!==null) || (part!==null && cursor!==undefined)) return json({error:"invalid_request"},400);
  try {
    if (!id) {
      const page = await bucket.list({prefix:INBOX,delimiter:"/",limit:8,cursor});
      const ids = page.delimitedPrefixes.map(p=>p.slice(INBOX.length,-1)).filter(id=>uuid.test(id));
      const batches = (await Promise.all(ids.map(id=>summarize(bucket,id)))).filter(b=>b.receivedAt!==null);
      return json({batches,nextCursor:page.truncated?page.cursor:null});
    }
    if (!part) {
      const page = await partsFor(bucket,id,24,cursor);
      if (!page.objects.length && !cursor) return json({error:"intake_not_found"},404);
      const parts = await Promise.all(page.objects.map(async o => ({
        part:Number(o.key.slice(prefixFor(id).length,-5)), receivedAt:o.uploaded.toISOString(), size:o.size,
        counts:await counts(bucket,o)
      })));
      return json({parts,nextCursor:page.truncated?page.cursor:null});
    }
    const o = await bucket.get(prefixFor(id)+part+".json");
    if (!o || o.size<1 || o.size>MAX_BYTES) return json({error:"intake_not_found"},404);
    if (view==="raw") return new Response(o.body,{headers:{...safe,
      "Content-Type":"application/json; charset=utf-8","Content-Disposition":'attachment; filename="blocktok-'+id+'-part-'+part+'.json"'}});
    const envelope=await o.json();
    if (!Array.isArray(envelope.records)) return json({error:"intake_unavailable"},503);
    return json({records:envelope.records.map(r=>({username:r.username,type:r.type,discoveredAt:r.discoveredAt,source:r.source,reasonCode:r.reasonCode}))});
  } catch { return json({error:"intake_unavailable"},503); }
}
