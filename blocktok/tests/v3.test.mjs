import test from "node:test";
import assert from "node:assert/strict";
import worker from "../runtime/receiver.mjs";
import { BlockTokDelivery } from "../runtime/delivery.mjs";

const endpoint = "https://example.test/api/blocktok/v3/diagnostics";
const empty = { status: "not_visible" };
const flag = {
  kind: "flag", content: "shop",
  fields: {
    handle: { status: "visible", value: "sample.creator" },
    category: empty, name: { status: "visible", value: "Sample & Sons" },
    caption: { status: "visible", value: "Try the red lamp #Decor" },
    product: { status: "visible", value: "Red Table Lamp" }
  }
};
const report = (events = [[21,"miss","observed",4,[],2,flag]]) => ({
  schema:3, blocktok:"1.2.73", tiktok:"48.1.0", ios:"27.2.1",
  events, counts:{skipped:2,trimmed:3,coalesced:4}
});

function installFixture(t) {
  const issues = [];
  const comments = [];
  const state = new Map();
  let lose, deny, limit, inaccurate, latest, drop = 0, postAttempts = 0, listOverride;
  let now = Date.now();
  t.mock.method(Date,"now",()=>now);
  t.mock.method(globalThis,"fetch",async (route,init) => {
    if(route.endsWith("/releases/latest") && latest) {
      assert.equal(new Headers(init.headers).get("Authorization"),"Bearer "+env.GITHUB_ISSUE_CREATE_TOKEN);
      const root="https://github.com/itschase/BlockTok/releases";
      return Response.json({tag_name:latest,html_url:root+"/tag/"+latest,draft:false,prerelease:false,
        assets:["BlockTok.dylib","SHA256.txt"].map(name=>({name,size:50,state:"uploaded",
          digest:"sha256:"+"a".repeat(64),browser_download_url:root+"/download/"+latest+"/"+name}))
      });
    }
    const collection=route.includes("/comments")?comments:issues;
    if (init.method==="GET") return listOverride?.(new URL(route), collection) ?? Response.json(collection);
    postAttempts++;
    if (collection===comments && drop>0) {
      drop--;
      throw new Error("synthetic interrupted GitHub write before publication");
    }
    if (deny===collection) {
      deny=null;
      return Response.json({}, {status:429, headers:{"Retry-After":"75"}});
    }
    const entry={...JSON.parse(init.body),...(collection===issues
      ? {number:issues.length+10} : {id:comments.length+100})};
    collection.push(entry);
    if (lose===collection) {
      lose=null;
      throw new Error("synthetic lost response");
    }
    if (inaccurate===collection) {
      inaccurate=null;
      return Response.json({...entry,body:"synthetic incomplete response"},{status:201});
    }
    return Response.json(entry,{status:201});
  });
  const env = {
    BLOCKTOK_AUTO_LOG_BUILDS:"1.2.72:0,1.2.73:0,1.2.75:0",
    GITHUB_ISSUE_CREATE_TOKEN:"mock",
    REPORT_LIMIT:{ limit:async ({key})=>({success:limit!==key}) },
    BLOCKTOK_REPORT_PUBLISHER:{
      getByName(marker) {
        if(!state.has(marker)) state.set(marker,new Map());
        const storage=state.get(marker);
        return new BlockTokDelivery({
          get: async key=>structuredClone(storage.get(key)),
          put: async (key,value)=>storage.set(key,structuredClone(value)),
          setAlarm: async time=>assert.ok(time>Date.now())
        },env);
      }
    }
  };
  function submit(value, headers={}) {
    return worker.fetch(new Request(endpoint,{
      method:"POST", body:JSON.stringify(value),
      headers:{"Content-Type":"application/json","BlockTok-Submission":"9a203990-ba36-4f39-a83b-a075d3452144",
        "BlockTok-Batch":"1","BlockTok-Report-Visibility":"public-github-v3",...headers}
    }),env);
  }
  return { env, issues, comments, submit, setLatest:tag=>{latest=tag;}, lose:which=>{lose=which;}, deny:which=>{deny=which;}, limit:key=>{limit=key;},
    inaccurate:which=>{inaccurate=which;}, advance:seconds=>{now+=seconds*1000;},
    dropComments:n=>{drop=n;}, attempts:()=>postAttempts, listWith:fn=>{listOverride=fn;} };
}

test("explicit Flag restores visible public fields as inert issue text and rejects private or stale metadata", async t => {
  const {issues,submit}=installFixture(t);
  for(const value of ["Hi @somebody","Phone 555-123-3456","my mail is me@example.com",
    "Password hunter two","Use verification code 42","ghp_LongOpaqueTokenData","Private message hello",
    "https://example.com","click example.com","<b>text</b>","Join #47\nOther", "abc\u202edef"]){
    const candidate=structuredClone(flag);
    candidate.fields.caption.value=value;
    assert.equal((await submit(report([[21,"miss","observed",4,[],2,candidate]]))).status,400,value);
  }
  for(const row of [[21,"miss","observed",4,[],0,flag],[21,"live","observed",4,[],2,flag],
                    [21,"miss","observed",4,[],2,{...flag,viewer:"synthetic"}]])
    assert.equal((await submit(report([row]))).status,400);
  const handleWithNewline=structuredClone(flag);
  handleWithNewline.fields.handle.value="sample.creator\n";
  assert.equal((await submit(report([[21,"miss","observed",4,[],2,handleWithNewline]]))).status,400);
  const good=await submit(report());
  assert.equal(good.status,201);
  const receipt=await good.json();
  assert.equal(receipt.issue,10);
  assert.equal(receipt.published,true);
  assert.equal(receipt.rows,1);
  assert.match(receipt.digest,/^[a-f0-9]{64}$/);
  assert.match(issues[0].body,/handle: <code>&#64;sample\.creator<\/code>/);
  assert.match(issues[0].body,/<code>Sample &#38; Sons<\/code>/);
  assert.match(issues[0].body,/<code>Try the red lamp &#35;Decor<\/code>/);
  assert.match(issues[0].body,/category: not_visible/);
  assert.match(issues[0].body,/Skipped: 2 · Trimmed: 3 · Coalesced: 4/);
  assert.equal((await submit(report())).status,200);
  assert.equal(issues.length,1);
  assert.equal((await submit(report([[22,"miss","observed",4,[],2,flag]]))).status,409);
});

test("session append requires consent and exact build. Lost publication receipts cannot repeat an issue or comment",async t=>{
  const f=installFixture(t);
  const headers={"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Preview":"0","BlockTok-Consent":"granted"};
  const a=report([[21,"search","eligible",5,[],2,null],[32,"block","sent",5,[],2,null]]);
  const b=report([[53,"search","settled",5,[],2,null],
    [54,"structure","observed",5,[],2,{kind:"ui",surface:"search",coverage:"container_only",
      nodes:[["add","MTKView","AWEPlayView","container","center","visible",true]]}]]);
  assert.equal((await f.submit(a,{...headers,"BlockTok-Consent":"denied"})).status,403);
  assert.equal((await f.submit(a,{...headers,"BlockTok-Preview":"2"})).status,403);
  assert.equal((await f.submit(report(),headers)).status,400);
  assert.equal((await f.submit(b,{...headers,"BlockTok-Batch":"2"})).status,409);
  f.limit("session:unknown");
  assert.equal((await f.submit(a,headers)).status,429);
  f.limit(null);
  f.lose(f.issues);
  assert.equal((await f.submit(a,headers)).status,503);
  f.advance(31);
  assert.equal((await f.submit(a,headers)).status,201);
  assert.equal(f.issues.length,1);
  f.deny(f.comments);
  const throttled=await f.submit(b,{...headers,"BlockTok-Batch":"2"});
  assert.equal(throttled.status,429);
  assert.equal(throttled.headers.get("Retry-After"),"75");
  assert.equal((await f.submit(b,{...headers,"BlockTok-Batch":"2"})).status,429);
  assert.equal(f.comments.length,0,"the stored GitHub backoff is enforced on receipt retries");
  f.advance(76);
  f.lose(f.comments);
  assert.equal((await f.submit(b,{...headers,"BlockTok-Batch":"2"})).status,503);
  f.advance(31);
  const appended=await f.submit(b,{...headers,"BlockTok-Batch":"2"});
  assert.equal(appended.status,201);
  assert.equal((await appended.json()).issue,10);
  assert.match(f.comments[0].body,/visit 2.*MTKView/s);
  assert.equal(f.comments.length,1);
  assert.equal((await f.submit(b,{...headers,"BlockTok-Batch":"2"})).status,200);
  assert.equal(f.comments.length,1);
});

test("long v3 reports publish every part in order across a rejected append",async t=>{
  const f=installFixture(t);
  const detail="UI class: Class"+("a".repeat(145));
  const events=Array.from({length:580},(_,i)=>[i,"search","settled",i+1,[detail],1,null]);
  const logs=report(events);
  f.deny(f.comments);
  assert.equal((await f.submit(logs)).status,429);
  assert.equal(f.issues.length,1);
  f.advance(76);
  f.inaccurate(f.comments);
  assert.equal((await f.submit(logs)).status,503,"a GitHub 201 with the wrong returned body cannot confirm publication");
  assert.equal(f.comments.length,1);
  f.advance(31);
  const success=await f.submit(logs);
  assert.equal(success.status,201);
  assert.equal((await success.json()).rows,events.length);
  const pages=[...f.issues,...f.comments];
  assert.ok(pages.length>1);
  assert.ok(pages.every(page=>Buffer.byteLength(page.body)<49000));
  const times=pages.flatMap(page=>Array.from(page.body.matchAll(/(\d+) ms \| search/g),m=>Number(m[1])));
  assert.deepEqual(times,events.map(event=>event[0]));
});

test("a stalled multipart comment can recover, then later automatic batches keep the original issue", async t => {
  const f=installFixture(t);
  const headers={"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Preview":"0","BlockTok-Consent":"granted"};
  const rows=Array.from({length:580},(_,i)=>[i,"search","settled",i+1,
    ["UI class: Class"+"a".repeat(145)],1,null]);
  const batch=report(rows);
  f.dropComments(1);
  assert.equal((await f.submit(batch,headers)).status,503);
  assert.equal(f.issues.length,1);
  assert.equal(f.comments.length,0);
  assert.equal(f.attempts(),2);
  f.advance(32);
  assert.equal((await f.submit(batch,headers)).status,409);
  assert.equal(f.attempts(),2);
  f.advance(30);
  assert.equal((await f.submit(batch,headers)).status,409);
  assert.equal(f.attempts(),2,"two negative reads alone cannot bypass the visibility grace period");
  f.advance(60);
  const recovered=await f.submit(batch,headers);
  assert.equal(recovered.status,201);
  assert.equal((await recovered.json()).issue,10);
  assert.equal(f.issues.length,1);
  assert.deepEqual([...f.issues,...f.comments].flatMap(p =>
    Array.from(p.body.matchAll(/(\d+) ms \| search/g),m=>Number(m[1]))),rows.map(row=>row[0]));
  const count=f.comments.length;
  assert.equal((await f.submit(batch,headers)).status,200);
  assert.equal(f.comments.length,count);
  const following=await f.submit(report([[600,"search","settled",601,[],1,null]]),
    {...headers,"BlockTok-Batch":"2"});
  assert.equal(following.status,201);
  assert.equal((await following.json()).issue,10);
});

test("an ambiguous recovery never sends a second recovery write", async t => {
  const f=installFixture(t);
  const headers={"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Preview":"0","BlockTok-Consent":"granted"};
  assert.equal((await f.submit(report([[1,"search","settled",1,[],1,null]]),headers)).status,201);
  const batch=report([[2,"search","settled",2,[],1,null]]);
  const next={...headers,"BlockTok-Batch":"2"};
  f.dropComments(2);
  assert.equal((await f.submit(batch,next)).status,503);
  f.advance(121);
  assert.equal((await f.submit(batch,next)).status,409,"one well-aged negative scan still isn't enough");
  f.advance(30);
  assert.equal((await f.submit(batch,next)).status,503);
  f.advance(121);
  assert.equal((await f.submit(batch,next)).status,409);
  f.advance(31);
  assert.equal((await f.submit(batch,next)).status,409);
  assert.equal(f.attempts(),3);
  assert.equal(f.comments.length,0);
});

test("reconciliation follows complete pagination and refuses to replay an edited marker", async t => {
  const f=installFixture(t);
  const h={"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Preview":"0","BlockTok-Consent":"granted"};
  const one=report([[1,"search","settled",1,[],1,null]]);
  const two=report([[2,"search","settled",2,[],1,null]]);
  assert.equal((await f.submit(one,h)).status,201);
  f.lose(f.comments);
  const next={...h,"BlockTok-Batch":"2"};
  assert.equal((await f.submit(two,next)).status,503);
  f.listWith((url, entries) => {
    assert.equal(url.searchParams.get("per_page"),"100");
    return url.searchParams.get("page")==="1"
      ? Response.json(Array.from({length:100},(_,i)=>({id:1000+i,body:"unrelated"})))
      : Response.json(entries.map(e=>({...e,body:e.body.split("\n")[0]+"\nEdited"})));
  });
  f.advance(121);
  for(let i=0;i<3;i++) {
    assert.equal((await f.submit(two,next)).status,409);
    f.advance(31);
  }
  assert.equal(f.comments.length,1);
  assert.equal(f.attempts(),2);
  f.listWith((url,entries)=>Response.json(entries.map(e=>({...e,body:e.body.replace(/\n/g,"\r\n")}))));
  assert.equal((await f.submit(two,next)).status,201);
  assert.equal(f.attempts(),2);
});

test("1.2.73 structure attachment scalars are compatible in manual and automatic reports", async t => {
  const f=installFixture(t);
  const session={"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Preview":"0",
    "BlockTok-Consent":"granted","BlockTok-Submission":"4d2fb140-5174-475d-b0cd-a0c781a24890"};
  const structure=(value)=>[[21,"structure","observed",5,[],2,
    {kind:"ui",surface:"live",coverage:"truncated",nodes:[
      ["add","ExampleControl","ExampleContainer","control","center","visible",value],
      ["remove","ExamplePlayer","ExampleContainer","player","center","unknown",0]
    ]}]];
  for (const value of ["1", 2, null, {}, -1]){
    assert.equal((await f.submit(report(structure(value)))).status,400);
  }
  const incompatible=report(structure(1));
  incompatible.blocktok="1.2.74";
  assert.equal((await f.submit(incompatible)).status,400);
  assert.equal((await f.submit(report(structure(1)))).status,201);
  assert.equal((await f.submit(report(structure(1)),session)).status,201);
  assert.match(f.issues[0].body,/visible, attached/);
  assert.match(f.issues[0].body,/unknown, detached/);
  const result=await f.submit(report(structure(0)),{...session,"BlockTok-Batch":"2"});
  assert.equal(result.status,201);
  const ack=await result.json();
  assert.equal(ack.issue,11);
  assert.equal(ack.sequence,2);
  assert.equal(ack.rows,1);
  assert.match(f.comments[0].body,/visible, detached/);
});

test("1.2.75 numeric attachment flags work for both explicit and opted-in automatic uploads", async t => {
  const f = installFixture(t);
  const input = report([[21,"structure","observed",5,[],2,{
    kind:"ui",surface:"live",coverage:"truncated",
    nodes:[["add","ExampleControl","ExampleContainer","control","center","visible",1]]
  }]]);
  input.blocktok = "1.2.75";
  const auto = {"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Preview":"0",
    "BlockTok-Consent":"granted","BlockTok-Submission":"252a7d6a-80d0-463b-948e-6e7ac6c86748"};
  assert.equal((await f.submit(input)).status,201);
  assert.equal((await f.submit(input,auto)).status,201);
  for (const invalid of [2, "1"]) {
    const next = structuredClone(input);
    next.events[0][6].nodes[0][6] = invalid;
    assert.equal((await f.submit(next)).status,400);
  }
});

test("1.2.76 accepts only numeric 0/1 attachment flags in manual and automatic uploads", async t => {
  const f = installFixture(t);
  f.env.BLOCKTOK_AUTO_LOG_BUILDS += ",1.2.76:0";
  const payload = report([[21,"structure","observed",5,[],2,{
    kind:"ui",surface:"live",coverage:"delta",nodes:[
      ["add","ExampleControl","ExampleContainer","control","center","visible",1],
      ["remove","ExamplePlayer","ExampleContainer","player","center","unknown",0]
    ]
  }]]);
  payload.blocktok = "1.2.76";
  const auto = {"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Preview":"0",
    "BlockTok-Consent":"granted","BlockTok-Submission":"967069c3-c497-4895-b893-0b2135a0de7c"};
  assert.equal((await f.submit(payload)).status,201);
  assert.equal((await f.submit(payload,auto)).status,201);
  for (const flag of ["0","1",2,-1,null,{}]) {
    const invalid = structuredClone(payload);
    invalid.events[0][6].nodes[0][6] = flag;
    assert.equal((await f.submit(invalid)).status,400);
    assert.equal((await f.submit(invalid,auto)).status,400);
  }
});

test("managed policy overrides legacy allowlist on opted-in session uploads without altering manual reports", async t => {
  const { env, submit, issues, setLatest } = installFixture(t);
  const session = report([[21,"search","eligible",5,[],2,null]]);
  const headers = {
    "BlockTok-Report-Visibility": "public-session-v3", "BlockTok-Consent": "granted", "BlockTok-Preview":"0"
  };
  env.BLOCKTOK_MANAGED_POLICY = { allowlist:[],channels:{stable:"latest",preview:"latest"} };
  let response = await submit(session,headers);
  assert.equal(response.status,503);
  assert.deepEqual(await response.json(),{error:"policy_unavailable"});
  setLatest("v1.2.74");
  response = await submit(session,headers);
  assert.equal(response.status,403);
  assert.equal((await response.json()).error,"automatic_logging_disabled");
  assert.equal(issues.length,0);
  response = await submit(report());
  assert.equal(response.status,201);
  setLatest("v1.2.73");
  env.BLOCKTOK_MANAGED_POLICY.denied = ["1.2.73:0"];
  response = await submit(session,headers);
  assert.equal(response.status,403);
  env.BLOCKTOK_MANAGED_POLICY.denied = [];
  response = await submit(session,{...headers,"BlockTok-Consent":"denied"});
  assert.equal(response.status,403);
  response = await submit(session,headers);
  assert.equal(response.status,201);
  assert.equal(issues.length,2);
});

test("latest stable 1.3.0 LIVE structure reaches GitHub and retries acknowledge the same issue",async t=>{
  const {env,submit,issues,comments,setLatest}=installFixture(t);
  env.BLOCKTOK_MANAGED_POLICY={allowlist:[],channels:{stable:"latest",preview:"latest"}};
  setLatest("v1.3.0");
  const auto={"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Consent":"granted","BlockTok-Preview":"0"};
  const payload=report([[0,"interruption","observed",0,[],0,null],[21,"structure","observed",5,[],2,{
    kind:"ui",surface:"live",coverage:"baseline",nodes:[
      ["add","ExampleControl","ExampleContainer","control","center","visible",1],
      ["add","ExamplePlayer","ExampleContainer","player","center","unknown",0]
    ]
  }]]);
  payload.blocktok="1.3.0";
  for(const flag of ["0","1",2,-1,null,{}]){
    const invalid=structuredClone(payload);
    invalid.events[1][6].nodes[0][6]=flag;
    assert.equal((await submit(invalid,auto)).status,400);
  }
  assert.equal((await submit(payload,{...auto,"BlockTok-Consent":"denied"})).status,403);
  assert.equal(issues.length,0);
  const first=await submit(payload,auto);
  assert.equal(first.status,201);
  const receipt=await first.json();
  assert.equal(receipt.rows,2);
  assert.equal(receipt.published,true);
  assert.match(issues[0].body,/visible, attached/);
  assert.match(issues[0].body,/unknown, detached/);
  const replay=await submit(payload,auto);
  assert.equal(replay.status,200);
  assert.deepEqual(await replay.json(),receipt);
  const append=structuredClone(payload);
  append.events[1][6].nodes[0][6]=true;
  append.events[1][6].nodes[1][6]=false;
  const next=await submit(append,{...auto,"BlockTok-Batch":"2"});
  assert.equal(next.status,201);
  assert.equal((await next.json()).issue,receipt.issue);
  assert.equal(issues.length,1);
  assert.equal(comments.length,1);
});

test("a mixed invalid diagnostic batch identifies only invalid row indexes without publishing", async t=>{
  const {env,submit,issues,setLatest}=installFixture(t);
  env.BLOCKTOK_MANAGED_POLICY={allowlist:[],channels:{stable:"latest",preview:"latest"}};
  setLatest("v1.3.0");
  const auto={"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Consent":"granted","BlockTok-Preview":"0"};
  const payload=report([
    [0,"feedback","observed",1,["LIVE choice: this stream"],0,null],
    [1,"shop","skipped",2,["unknown optional detail"],2,null],
    [2,"shop","skipped",2,["Shop anchor owner mismatch","Search"],2,null]
  ]);
  payload.blocktok="1.3.0";
  const failure=await submit(payload,auto);
  assert.equal(failure.status,400);
  assert.deepEqual(await failure.json(),{error:"invalid_report",invalidRows:[1]});
  assert.equal(issues.length,0);
  payload.events.splice(1,1);
  const receipt=await submit(payload,auto);
  assert.equal(receipt.status,201);
  assert.equal((await receipt.json()).rows,2);
  assert.equal(issues.length,1);
});

test("stored ack opt-in never falls through to public publication and is explicit, not version-derived",async t=>{
  const f=installFixture(t);
  const v140={...report(),blocktok:"1.4.0"};
  const header={"X-BlockTok-Diagnostic-Ack":"stored-v1"};
  const disabled=await f.submit(v140,header);
  assert.equal(disabled.status,503);
  assert.equal((await disabled.json()).error,"storage_ack_unavailable");
  assert.equal((await f.submit(v140,{"X-BlockTok-Diagnostic-Ack":"unsupported"})).status,400);
  assert.equal(f.issues.length,0);
  let forwarded;
  f.env.BLOCKTOK_DIAGNOSTIC_WINDOWS="1";
  f.env.BLOCKTOK_REPORT_PUBLISHER={getByName:()=>({queuedPublish:input=>{
    forwarded=input;return Response.json({accepted:true,sequence:input.sequence,digest:input.digest,rows:input.rows},{status:202});
  }})};
  const queued=await f.submit(v140,header);
  assert.equal(queued.status,202);
  assert.equal(forwarded.storedAck,true);
  assert.equal(forwarded.report.blocktok,"1.4.0");
  const githubToken=f.env.GITHUB_ISSUE_CREATE_TOKEN;
  delete f.env.GITHUB_ISSUE_CREATE_TOKEN;
  assert.equal((await f.submit(v140,header)).status,202);
  assert.equal((await f.submit(v140)).status,503);
  f.env.GITHUB_ISSUE_CREATE_TOKEN=githubToken;
  await f.submit(v140);
  assert.equal(forwarded.storedAck,false);
});

test("queued wire eligibility is explicit and restricted to legacy public 1.3.5",async t=>{
  const f=installFixture(t);f.env.BLOCKTOK_DIAGNOSTIC_WINDOWS="1";
  let forwarded;
  f.env.BLOCKTOK_REPORT_PUBLISHER={getByName:()=>({queuedPublish:input=>{
    forwarded=input;return Response.json({},{status:503});
  }})};
  for(const [version,headers,expected] of [
    ["1.3.5",{},"manual"],
    ["1.3.5",{"X-BlockTok-Diagnostic-Ack":"stored-v1"},null],
    ["1.4.0",{},null],
    ["1.2.73",{},null]
  ]){
    await f.submit({...report(),blocktok:version},headers);
    assert.equal(forwarded.publicMode,expected);
  }
});

test("1.4.0 inline publication is explicit, stored-only, and still requires exact automatic policy",async t=>{
  const f=installFixture(t);f.env.BLOCKTOK_DIAGNOSTIC_WINDOWS="1";
  let forwarded;
  f.env.BLOCKTOK_REPORT_PUBLISHER={getByName:()=>({queuedPublish:input=>{
    forwarded=input;return Response.json({accepted:true,sequence:input.sequence,digest:input.digest,rows:input.rows},{status:202});
  }})};
  const opt={"BlockTok-Publication":"github-inline-v1","X-BlockTok-Diagnostic-Ack":"stored-v1"};
  const v140={...report([[0,"interruption","observed",0,[],0,null]]),blocktok:"1.4.0"};
  assert.equal((await f.submit(v140,{"BlockTok-Publication":"github-inline-v1"})).status,400);
  assert.equal((await f.submit(v140,{...opt,"BlockTok-Publication":"future-mode"})).status,400);
  assert.equal((await f.submit({...v140,blocktok:"1.4.1"},opt)).status,400);
  const receipt=await f.submit(v140,opt);
  assert.equal(receipt.status,202);
  assert.match((await receipt.json()).digest,/^[a-f0-9]{64}$/);
  assert.equal(forwarded.publicMode,"inline-v1:manual");
  assert.equal((await f.submit(v140,{"X-BlockTok-Diagnostic-Ack":"stored-v1"})).status,202);
  assert.equal(forwarded.publicMode,null);
  f.env.BLOCKTOK_AUTO_LOG_BUILDS="1.4.0:287";
  const auto={...opt,"BlockTok-Report-Visibility":"public-session-v3","BlockTok-Preview":"287"};
  assert.equal((await f.submit(v140,auto)).status,403);
  assert.equal((await f.submit(v140,{...auto,"BlockTok-Consent":"granted","BlockTok-Preview":"288"})).status,403);
  assert.equal((await f.submit(v140,{...auto,"BlockTok-Consent":"granted"})).status,202);
  assert.equal(forwarded.publicMode,"inline-v1:session");
  assert.equal(f.issues.length,0);
});
