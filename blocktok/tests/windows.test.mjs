import test from "node:test";
import assert from "node:assert/strict";
import { DiagnosticWindows } from "../runtime/windows.mjs";

function fixture(t){
  let now=2_000_000, failMetadata=false, failPin=false;
  const db=new Map(),logs=new Map(),retention=new Map(),posts=[];
  const copy=v=>structuredClone(v);
  const storage={get:async k=>copy(db.get(k)),put:async(k,v)=>{
    if(typeof k==="string")db.set(k,copy(v));
    else {if(failMetadata){failMetadata=false;throw Error("metadata write interrupted");}
      for(const [key,value] of Object.entries(k))db.set(key,copy(value));}
  },list:async({prefix})=>new Map([...db].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k,copy(v)])),
  delete:async k=>db.delete(k),getAlarm:async()=>db.get("_alarm")??null,setAlarm:async n=>db.set("_alarm",n)};
  const REPORTS={put:async(k,v,options)=>{if(!options&&failPin){failPin=false;throw Error("log pin interrupted");}
    logs.set(k,v);retention.set(k,options?.expirationTtl??null);},get:async k=>logs.get(k)??null,
    delete:async k=>logs.delete(k),
    list:async({prefix})=>({keys:[...logs.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name})),list_complete:true})};
  const env={REPORTS,GITHUB_ISSUE_CREATE_TOKEN:"test-token",REPORT_LIMIT:{limit:async()=>({success:true})}};
  const open=()=>new DiagnosticWindows(storage,env,()=>now);
  const received=[];
  let lose=false,denied=false,drop=false;
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    if(opts.method==="GET")return Response.json(received.filter(p=>url.startsWith(p.url)).map(p=>p.data));
    if(denied)return Response.json({}, {status:429});
    if(drop)throw Error("request not delivered");
    const data=JSON.parse(opts.body);
    posts.push({url,data});
    const reply={body:data.body,...(url.endsWith("/comments")?{id:123}:{number:100+posts.length})};
    received.push({url,data:reply});
    if(lose)throw Error("lost response");
    return Response.json(reply,{status:201});
  });
  const batch=(marker,sequence,report,prior)=>({marker,sequence,digest:marker+":"+sequence,rows:1,report,prior});
  return {open,advance:ms=>now+=ms,now:()=>now,batch,posts,db,logs,retention,lose:value=>lose=value??true,deny:value=>denied=value,drop:value=>drop=value,failMetadata:()=>failMetadata=true,failPin:()=>failPin=true};
}

test("publish all expedites every pending window across bounded alarm batches",async t=>{
  const f=fixture(t),queue=f.open();
  for(let i=0;i<8;i++)await queue.publish(f.batch("queued-"+i,1,{events:[i]}));
  const res=await queue.flushAll();
  assert.equal(res.expeditedWindows,8);
  assert.equal(res.pendingWindows,8);
  assert.equal(f.posts.length,0,"the admin request must not wait for GitHub");
  assert.equal((await queue.flushAll()).expeditedWindows,0);
  f.advance(1000);
  await f.open().alarm();
  f.advance(1000);
  await f.open().alarm();
  assert.equal(f.posts.length,6);
  f.advance(1000);
  await f.open().alarm();
  assert.equal(f.posts.length,6,"the existing write budget still applies");
  f.advance(60_000);
  await f.open().alarm();
  assert.equal(f.posts.length,8);
  assert.equal((await queue.status()).pendingWindows,0);
});

test("publish all leaves existing retry backoff and later arrivals alone",async t=>{
  const f=fixture(t),queue=f.open();
  await queue.publish(f.batch("retry",1,{events:[]}));
  f.deny(true);
  await queue.flush();
  f.deny(false);
  const before=(await queue.status()).nextAt;
  await queue.publish(f.batch("pending",1,{events:[]}));
  assert.equal((await queue.flushAll()).expeditedWindows,1);
  await queue.publish(f.batch("new",1,{events:[]}));
  f.advance(1000);
  await queue.alarm();
  assert.equal(f.posts.length,1);
  const status=await queue.status();
  assert.equal(status.pendingWindows,2);
  assert.equal(status.nextAt,before);
});

test("same session collects in a fixed window and publishes one owner-only file link",async t=>{
  const f=fixture(t),queue=f.open();
  const first=f.batch("a",1,{events:["private-first"]}), second=f.batch("a",2,{events:["private-second"]});
  assert.equal((await queue.publish(first)).status,503);
  const due=(await queue.status()).nextAt;
  f.advance(29*60_000);
  assert.equal((await f.open().publish(second)).status,503);
  assert.equal((await queue.publish(first)).status,503);
  assert.equal((await queue.status()).pendingReports,2);
  assert.equal((await queue.status()).nextAt,due);
  assert.equal(f.posts.length,0);
  f.advance(60_000);
  await f.open().alarm();
  assert.equal(f.posts.length,1);
  assert.doesNotMatch(f.posts[0].data.body,/private-first|private-second/);
  const group=f.posts[0].data.body.match(/diagnostic-log\/([a-f0-9-]+)/)[1];
  const file=await queue.log(group);
  assert.match(file.headers.get("Content-Disposition"),/\.log"/);
  assert.match(file.headers.get("Cache-Control"),/private, no-store/);
  const full=await file.text();
  assert.match(full,/private-first/);
  assert.match(full,/private-second/);
  assert.equal((await (await queue.publish(first)).json()).issue,101);
  assert.equal((await (await queue.publish(second)).json()).issue,101);
  assert.equal((await queue.status()).pendingReports,0);
  const later=f.batch("a",3,{events:["private-third"]});
  assert.equal((await queue.publish(later)).status,503);
  assert.equal(f.posts.length,1);
  await queue.flush();
  assert.equal(f.posts.length,2);
  assert.match(f.posts[1].url,/\/issues\/101\/comments$/);
  assert.equal((await (await queue.publish(later)).json()).issue,101);
});
test("isolates sessions, respects prior issue, and reconciles a lost GitHub response without reposting",async t=>{
  const f=fixture(t),queue=f.open();
  const prior={published:true,issue:77,sequence:1,digest:"old",rows:1};
  const fromExisting=f.batch("old",2,{events:["old-private"]},prior);
  await queue.publish(fromExisting);
  await queue.publish(f.batch("another",1,{events:["new-private"]}));
  assert.equal((await queue.status()).pendingWindows,2);
  f.lose();
  await queue.flush();
  assert.equal(f.posts.length,1);
  assert.match(f.posts[0].url,/\/issues\/77\/comments$/);
  f.advance(60_000);
  await f.open().flush();
  assert.equal(f.posts.length,1,"GET reconciliation never reposts after a lost response");
  assert.equal((await (await queue.publish(fromExisting)).json()).issue,77);
  assert.equal((await queue.status()).pendingWindows,1);
  assert.equal((await queue.log("invalid")).status,404);
});

test("a fresh window pins the prior issue before the client retrieves the prior receipt",async t=>{
  const f=fixture(t),queue=f.open();
  const a=f.batch("same-session",1,{events:["one"]}), b=f.batch("same-session",2,{events:["two"]});
  await queue.publish(a);
  await queue.flush();
  assert.equal(f.posts.length,1);
  // An arrival can happen after filing but before a retry retrieves the receipt.
  assert.equal((await f.open().publish(b)).status,503);
  await queue.flush();
  assert.equal(f.posts.length,2);
  assert.match(f.posts[1].url,/\/issues\/101\/comments$/);
  assert.equal((await (await queue.publish(a)).json()).issue,101);
  assert.equal((await (await queue.publish(b)).json()).issue,101);
});

test("stored acknowledgments are exact durable receipts, distinct from public publication",async t=>{
  const f=fixture(t);const first={...f.batch("stored",1,{events:["one"]}),storedAck:true};
  const second={...f.batch("stored",2,{events:["two"]}),storedAck:true};
  const res=await f.open().publish(first);
  assert.equal(res.status,202);
  assert.deepEqual(await res.json(),{accepted:true,sequence:1,digest:first.digest,rows:1});
  assert.deepEqual([...f.retention.values()],[7*86400,null],"final log pin uses its own key with no pre-post expiry");
  assert.equal((await f.open().publish({...second,sequence:3})).status,409);
  assert.equal((await f.open().publish({...first,digest:"other bytes"})).status,409);
  f.advance(29*60_000);
  assert.equal((await f.open().publish(second)).status,202);
  assert.equal((await f.open().publish(first)).status,202);
  assert.equal((await f.open().publish({...first,storedAck:false})).status,503);
  assert.equal([...f.logs.keys()].filter(key=>key.startsWith("diag-group:")).length,2);
  assert.equal(f.posts.length,0);
  f.advance(60_000);
  await f.open().alarm();
  assert.equal(f.posts.length,1);
  assert.match(f.posts[0].data.body,/Download diagnostics \(Apps admin sign-in required\)/);
  const legacy=await f.open().publish({...first,storedAck:false});
  assert.equal(legacy.status,201);
  assert.deepEqual(await legacy.json(),{published:true,issue:101,sequence:1,digest:first.digest,rows:1});
  assert.equal((await f.open().publish({...second,storedAck:false})).status,201);
});
test("acknowledges the next window while a sealed predecessor awaits confirmation",async t=>{
  const f=fixture(t),batch=(n)=>({...f.batch("stored",n,{events:[n]}),storedAck:true});
  assert.equal((await f.open().publish(batch(1))).status,202);
  f.lose();
  await f.open().flush();
  assert.equal(f.posts.length,1);
  f.advance(10_000);
  assert.equal((await f.open().publish(batch(2))).status,202);
  assert.equal((await f.open().publish(batch(3))).status,202);
  assert.equal((await f.open().status()).pendingWindows,2);
  f.lose(false);
  f.advance(60_000);
  await f.open().flush();
  assert.equal(f.posts.length,1,"an ambiguous earlier issue is reconciled, never recreated");
  await f.open().flush();
  assert.equal(f.posts.length,2);
  assert.match(f.posts[1].url,/\/issues\/101\/comments$/);
  assert.match(f.posts[1].data.body,/Download diagnostics \(Apps admin sign-in required\)/);
});
test("accepted logs survive long GitHub outages and are deleted seven days after filing",async t=>{
  const f=fixture(t),batch={...f.batch("stored",1,{events:["one"]}),storedAck:true};
  f.deny(true);
  assert.equal((await f.open().publish(batch)).status,202);
  f.advance(8*86400_000);
  await f.open().alarm();
  assert.equal([...f.logs.keys()].filter(key=>key.startsWith("diag-group:")).length,1);
  assert.equal((await f.open().status()).pendingReports,1);
  f.deny(false);
  f.advance(60_000);
  await f.open().alarm();
  assert.equal(f.posts.length,1);
  const id=f.posts[0].data.body.match(/diagnostic-log\/([a-f0-9-]+)/)[1];
  assert.ok((await f.open().log(id)).ok);
  f.advance(7*86400_000);
  await f.open().alarm();
  assert.equal([...f.logs.keys()].filter(key=>key.startsWith("diag-group:")).length,0);
  assert.equal((await f.open().log(id)).status,404);
});

test("metadata and retention faults never acknowledge an incomplete write",async t=>{
  const f=fixture(t),input={...f.batch("faults",1,{events:["one"]}),storedAck:true};
  f.failMetadata();
  await assert.rejects(f.open().publish(input),/metadata write interrupted/);
  assert.equal((await f.open().status()).pendingReports,0);
  assert.deepEqual([...f.retention.values()],[7*86400],"unindexed staging object has a TTL");
  f.failPin();
  await assert.rejects(f.open().publish(input),/log pin interrupted/);
  assert.equal((await f.open().status()).pendingReports,1);
  assert.equal((await f.open().publish(input)).status,202);
  assert.equal((await f.open().status()).pendingReports,1);
  const verified=[...f.retention.values()];
  assert.equal(verified.filter(n=>n===null).length,1,"only the indexed durable payload lost its TTL");
});

test("manual flush rescues an interrupted indexed log before publishing the summary",async t=>{
  const f=fixture(t),batch={...f.batch("pin-recovery",1,{events:["safe-recovery"]}),storedAck:true};
  f.failPin();
  await assert.rejects(f.open().publish(batch),/log pin interrupted/);
  assert.equal([...f.logs.keys()].filter(key=>key.startsWith("diag-group:")).length,0);
  await f.open().flush();
  assert.equal(f.posts.length,1);
  const id=f.posts[0].data.body.match(/diagnostic-log\/([a-f0-9-]+)/)[1];
  assert.match(await (await f.open().log(id)).text(),/safe-recovery/);
  assert.equal((await f.open().publish(batch)).status,202);
});

test("after the grace period a complete negative lookup permits one recovery",async t=>{
  const f=fixture(t), queue=f.open();
  await queue.publish(f.batch("recovery",1,{events:["private"]}));
  f.advance(30*60_000);
  f.drop(true);
  await queue.alarm();
  assert.equal(f.posts.length,0);
  f.advance(60_000);
  f.drop(false);
  await queue.alarm();
  assert.equal(f.posts.length,0,"do not replay during the grace period");
  f.advance(300_000);
  await queue.alarm();
  assert.equal(f.posts.length,0,"reconciliation records a retry, not another write yet");
  f.advance(1000);
  await queue.alarm();
  assert.equal(f.posts.length,1);
  assert.equal((await queue.status()).pendingWindows,0);
});

const publicMarker="a".repeat(64);
const publicReport=(version="1.3.5",size=1)=>({schema:3,blocktok:version,tiktok:"48.1.0",ios:"27.2.1",
  counts:{skipped:0,trimmed:0,coalesced:0},events:Array.from({length:size},(_,i)=>[i+125,"interruption","observed",0,[],0,null])});
const publicBatch=(f,sequence,report=publicReport(),extra={})=>({...f.batch(publicMarker,sequence,report),
  rows:report.events.length,publicMode:"session",...extra});

test("a public-authorized 1.3.5 window files one complete fenced log in the same issue",async t=>{
  const f=fixture(t);
  await f.open().publish(publicBatch(f,1));
  await f.open().publish(publicBatch(f,2));
  await f.open().flush();
  assert.equal(f.posts.length,1);
  const body=f.posts[0].data.body;
  const fence=String.fromCharCode(96).repeat(3);
  assert.ok(body.includes(fence+"text\n"));
  assert.equal(body.split(fence).length,3);
  assert.match(body,/Batch 1 of 2/);assert.match(body,/Batch 2 of 2/);
  assert.equal((body.match(/125 ms \| interruption \| observed/g)??[]).length,2);
  assert.doesNotMatch(body,/diag-group:|receivedAt|Apps admin sign-in required|before filing|intake window beginning|report batch|Complete redacted/);
  assert.ok(!body.includes(publicMarker));
  const first=await (await f.open().publish(publicBatch(f,1))).json();
  const second=await (await f.open().publish(publicBatch(f,2))).json();
  assert.equal(first.issue,101);assert.equal(second.issue,101);
  await f.open().publish(publicBatch(f,3));
  await f.open().flush();
  assert.match(f.posts[1].url,/\/issues\/101\/comments$/);
  assert.equal(f.posts[1].data.body.split(fence).length,3);
});

test("1.4.0 and stored-ack payloads never appear in the public issue even with a legacy eligibility value",async t=>{
  const f=fixture(t);
  await f.open().publish(publicBatch(f,1,publicReport("1.4.0")));
  await f.open().flush();
  assert.match(f.posts[0].data.body,/Apps admin sign-in required/);
  assert.doesNotMatch(f.posts[0].data.body,/125 ms/);
  const other={...publicBatch(f,1,publicReport(),{storedAck:true}),marker:"b".repeat(64)};
  await f.open().publish(other);
  await f.open().flush();
  assert.match(f.posts[1].data.body,/Apps admin sign-in required/);
  assert.doesNotMatch(f.posts[1].data.body,/125 ms/);
});

test("an oversized combined public report falls back to the private log without a partial transcript",async t=>{
  const f=fixture(t);
  await f.open().publish(publicBatch(f,1,publicReport("1.3.5",600)));
  await f.open().publish(publicBatch(f,2,publicReport("1.3.5",600)));
  await f.open().flush();
  assert.doesNotMatch(f.posts[0].data.body,/before filing|intake window beginning|report batch/);
  assert.match(f.posts[0].data.body,/Apps admin sign-in required/);
  assert.doesNotMatch(f.posts[0].data.body,/Batch 1 of 2|125 ms/);
});

test("missing KV keys and changed public values fail closed to a private link",async t=>{
  const f=fixture(t);
  const a=publicBatch(f,1);
  await f.open().publish(a);
  await f.open().publish(publicBatch(f,2));
  f.logs.delete([...f.logs.keys()][1]);
  await f.open().flush();
  assert.match(f.posts[0].data.body,/Apps admin sign-in required/);
  assert.doesNotMatch(f.posts[0].data.body,/125 ms/);
  const other={...a,marker:"c".repeat(64)};
  await f.open().publish(other);
  const last=[...f.logs.keys()].at(-1), saved=JSON.parse(f.logs.get(last));
  saved.report.events[0][0]=555;
  f.logs.set(last,JSON.stringify(saved));
  await f.open().flush();
  assert.match(f.posts[1].data.body,/Apps admin sign-in required/);
  assert.doesNotMatch(f.posts[1].data.body,/555 ms/);
});

test("new titles include the validated BlockTok version without exposing private logs",async t=>{
  const f=fixture(t),payload=publicReport("1.4.0");
  const batch={...publicBatch(f,1,payload,{storedAck:true}),version:"1.4.0"};
  await f.open().publish(batch);
  await f.open().flush();
  assert.match(f.posts[0].data.title,/^BlockTok 1\.4\.0 diagnostic session \([a-f0-9]{8}\)$/);
  assert.match(f.posts[0].data.body,/Apps admin sign-in required/);
  assert.doesNotMatch(f.posts[0].data.body,/125 ms/);
});

test("legacy title version recovery requires a complete same-version validated window",async t=>{
  const f=fixture(t);
  const stripVersion=()=>{
    const [key,group]=[...f.db].filter(([key,g])=>key.startsWith("window:")&&!g.issue).at(-1);
    delete group.version;f.db.set(key,group);
  };
  await f.open().publish(publicBatch(f,1,publicReport(),{publicMode:null}));
  stripVersion();
  await f.open().flush();
  assert.match(f.posts[0].data.title,/^BlockTok 1\.3\.5 diagnostic session \(/);
  const other={...publicBatch(f,1,publicReport("1.4.0"),{publicMode:null}),marker:"b".repeat(64)};
  await f.open().publish(other);
  await f.open().publish({...other,sequence:2,report:publicReport(),digest:"other:2"});
  stripVersion();
  await f.open().flush();
  assert.match(f.posts[1].data.title,/^BlockTok diagnostic session \(/);
  const missing={...other,marker:"c".repeat(64)};
  await f.open().publish(missing);
  stripVersion();
  f.logs.delete([...f.logs.keys()].at(-1));
  await f.open().flush();
  assert.match(f.posts[2].data.title,/^BlockTok diagnostic session \(/);
});

const inlineBatch=(f,sequence,extra={})=>({...publicBatch(f,sequence,publicReport("1.4.0"),
  {storedAck:true,publicMode:"inline-v1:session",version:"1.4.0"}),...extra});

test("disclosed 1.4.0 receives privately at once, then files one complete redacted log in its original issue",async t=>{
  const f=fixture(t),first=inlineBatch(f,1),second=inlineBatch(f,2);
  const a=await f.open().publish(first);
  assert.equal(a.status,202);
  assert.deepEqual(await a.json(),{accepted:true,sequence:1,digest:first.digest,rows:1});
  assert.equal((await f.open().publish(first)).status,202);
  assert.equal((await f.open().publish({...first,publicMode:null})).status,409);
  const due=(await f.open().status()).nextAt;
  f.advance(29*60_000);
  assert.equal((await f.open().publish(second)).status,202);
  assert.equal((await f.open().status()).nextAt,due);
  assert.equal(f.posts.length,0);
  f.advance(60_000);
  await f.open().alarm();
  assert.equal(f.posts.length,1);
  const {data}=f.posts[0], fence=String.fromCharCode(96).repeat(3);
  assert.match(data.title,/^BlockTok 1\.4\.0 diagnostic session \(/);
  assert.equal(data.body.split(fence).length,3);
  assert.equal((data.body.match(/125 ms \| interruption \| observed/g)||[]).length,2);
  assert.doesNotMatch(data.body,/Apps admin sign-in|Received 2 report/);
  assert.equal((await f.open().publish(inlineBatch(f,3))).status,202);
  await f.open().flush();
  assert.match(f.posts[1].url,/\/issues\/101\/comments$/);
});

test("a late public header cannot promote a private 1.4.0 receipt or mixed window",async t=>{
  const f=fixture(t),privateFirst=inlineBatch(f,1,{publicMode:null});
  assert.equal((await f.open().publish(privateFirst)).status,202);
  assert.equal((await f.open().publish(inlineBatch(f,1))).status,409);
  assert.equal((await f.open().publish(inlineBatch(f,2))).status,202);
  await f.open().flush();
  assert.match(f.posts[0].data.body,/Apps admin sign-in required/);
  assert.doesNotMatch(f.posts[0].data.body,/125 ms/);
});

test("interrupted pin rescue preserves the exact original 1.4.0 grant and full log",async t=>{
  const f=fixture(t),batch=inlineBatch(f,1);
  f.failPin();
  await assert.rejects(f.open().publish(batch),/log pin interrupted/);
  await f.open().flush();
  assert.equal(f.posts.length,1);
  assert.match(f.posts[0].data.body,/125 ms/);
  assert.equal((await f.open().publish(batch)).status,202);
});
