import test from "node:test";
import assert from "node:assert/strict";
import { DiagnosticWindows } from "../runtime/windows.mjs";

function fixture(t){
  let now=2_000_000;
  const db=new Map(),logs=new Map(),posts=[];
  const copy=v=>structuredClone(v);
  const storage={get:async k=>copy(db.get(k)),put:async(k,v)=>{
    if(typeof k==="string")db.set(k,copy(v));
    else for(const [key,value] of Object.entries(k))db.set(key,copy(value));
  },list:async({prefix})=>new Map([...db].filter(([k])=>k.startsWith(prefix)).map(([k,v])=>[k,copy(v)])),
  delete:async k=>db.delete(k),getAlarm:async()=>db.get("_alarm")??null,setAlarm:async n=>db.set("_alarm",n)};
  const REPORTS={put:async(k,v)=>logs.set(k,v),get:async k=>logs.get(k)??null,
    list:async({prefix})=>({keys:[...logs.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name})),list_complete:true})};
  const env={REPORTS,GITHUB_ISSUE_CREATE_TOKEN:"test-token",REPORT_LIMIT:{limit:async()=>({success:true})}};
  const open=()=>new DiagnosticWindows(storage,env,()=>now);
  const received=[];
  let lose=false;
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    if(opts.method==="GET")return Response.json(received.filter(p=>url.startsWith(p.url)).map(p=>p.data));
    const data=JSON.parse(opts.body);
    posts.push({url,data});
    const reply={body:data.body,...(url.endsWith("/comments")?{id:123}:{number:100+posts.length})};
    received.push({url,data:reply});
    if(lose)throw Error("lost response");
    return Response.json(reply,{status:201});
  });
  const batch=(marker,sequence,report,prior)=>({marker,sequence,digest:marker+":"+sequence,rows:1,report,prior});
  return {open,advance:ms=>now+=ms,now:()=>now,batch,posts,db,logs,lose:()=>lose=true};
}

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
