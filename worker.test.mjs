import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";

function readVisibleIssueLog(body) {
  assert.ok(Buffer.byteLength(body)<=49_000,"formatted issue body fits its byte budget");
  assert.doesNotMatch(body,/\x60{3}|<pre\b|<code\b/i);
  const metadata=body.match(/<p><strong>Schema:<\/strong> (\d+) · <strong>BlockTok:<\/strong> ([\d.]+) · <strong>TikTok:<\/strong> ([\d.]+) · <strong>iOS:<\/strong> ([\d.]+)<\/p>\n\n<p>([\s\S]+)<\/p>/);
  assert.ok(metadata,"log has visible metadata and one naturally wrapping paragraph");
  const [,schema,blocktok,tiktok,ios,rows]=metadata;
  const events=rows.split("<br>\n").map(row=>{
    const decoded=row.replace(/&(amp|lt|gt);/g,(_,entity)=>({amp:"&",lt:"<",gt:">"})[entity]);
    const match=decoded.match(/^(\d+) ms \| ([a-z_]+) \| ([a-z_]+) \| operation (\d+)(?: — (.+))?$/);
    assert.ok(match,decoded);
    const [,time,scope,kind,operation,evidence]=match;
    return [+time,scope,kind,+operation,...(+schema===2?[evidence?evidence.split(" · "):[]]:[])];
  });
  return {schema:+schema,blocktok,tiktok,ios,events};
}


test("public intake validates and rate limits reports while review remains private", async () => {
  const records = new Map();
  let blocked = false;
  const env = {
    REVIEW_KEY: "test-review",
    REPORT_LIMIT: { limit: async () => ({ success: !blocked }) },
    REPORTS: {
      put: async (key, value, options) => {
        assert.equal(options.expirationTtl, 604800);
        records.set(key, { value, metadata: options.metadata });
      },
      get: async key => { const record = records.get(key); return record ? JSON.parse(record.value) : null; },
      list: async () => ({ keys: [...records].map(([name, record]) => ({ name, metadata: record.metadata })), list_complete: true })
    }
  };
  const call = (path, options) => worker.fetch(new Request("https://example.test" + path, options), env);
  const body = { schema: 1, blocktok: "1.2.1", tiktok: "48.1.0", ios: "27.2.1", events: [[100, "live", "stream_cover", 0]] };
  const submit = (value) => call("/api/blocktok/v1/reports", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: typeof value === "string" ? value : JSON.stringify(value)
  });
  blocked = true;
  assert.equal((await submit(body)).status, 429);
  blocked = false;
  assert.equal((await submit({ ...body, privateText: "synthetic" })).status, 400);
  assert.equal((await submit({ ...body, events: [[100, "live", "@synthetic", 0]] })).status, 400);
  assert.equal((await submit(" ".repeat(150000))).status, 413);
  const created = await submit(body);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.equal((await call("/blocktok/inbox/" + id)).status, 401);
  assert.equal((await call("/blocktok/inbox/" + id, { headers: { Authorization: "Bearer test-invite" } })).status, 401);
  const review = { headers: { Authorization: "Bearer test-review" } };
  assert.deepEqual((await (await call("/blocktok/inbox/" + id, review)).json()).report, body);
  assert.equal((await (await call("/blocktok/inbox", review)).json()).reports[0].id, id);
  assert.equal((await call("/blocktok/inbox/", { headers: { Authorization: "Basic " + btoa("reviewer:test-review"), Accept: "text/html" } })).status, 200);
  const preview = { ...body, blocktok: "1.2.73", schema: 2, events: [
    [100, "search", "requested", 41, ["Search next item requested"]],
    [550, "search", "observed", 41, ["Search expected index centered on different post", "Search playback start unverified"]],
    [560, "search", "observed", 0, ["Search Flag enabled", "Search Quick Send enabled"]],
    [850, "feedback", "observed", 21, ["Feedback choice unverified", "Feedback acceptance unconfirmed at timeout"]]
  ] };
  const previewReceipt = await submit(preview);
  assert.equal(previewReceipt.status, 201);
  const previewId = (await previewReceipt.json()).id;
  assert.deepEqual((await (await call("/blocktok/inbox/" + previewId, review)).json()).report, preview);
  preview.events[1][4].push("Search arbitrary caption with @synthetic");
  assert.equal((await submit(preview)).status, 400);
  const detailed = { ...body, schema: 2, events: [[100, "external", "observed", 7,
    ["Other open requested", "Caller frame: bundled module", "Stack frame: GTok", "UI class: TTKController",
      "Native selector: dislikeAction:"]],
    [200, "external", "visible", 7, ["Native LIVE stream cover cleared", "External open accepted by iOS"]],
    [250, "block", "observed", 1, ["Native reply arrived late", "Native reply confirmed"]], [300, "network", "success", 2, ["DNS phase observed", "HTTP 2xx response"]]] };
  assert.equal((await submit(detailed)).status, 201);
  detailed.events[1][4].push("External open accepted by iOS appended text");
  assert.equal((await submit(detailed)).status, 400);
  detailed.events[1][4].pop();
  detailed.events[0][4].push("https://example.invalid/private");
  assert.equal((await submit(detailed)).status, 400);
});

test("private tickets only expose receipt references, never reports or old uploads", async () => {
  const kv = new Map([["report:c103b162-07e4-46fe-ada0-d4f1d733a8ba","previous report"]]);
  const pending=[], metadata=new Map();
  const ctx={waitUntil:p=>pending.push(p)};
  const env={PRIVATE_TICKET_KEY:"queue-secret",REVIEW_KEY:"review-secret",REPORT_LIMIT:{limit:async()=>({success:true})},
    REPORTS:{put:async(key,value,options)=>{assert.equal(options.expirationTtl,604800);kv.set(key,value);metadata.set(key,options.metadata);},
      list:async({prefix})=>({keys:[...kv.keys()].filter(k=>k.startsWith(prefix)).map(name=>({name,metadata:metadata.get(name)})),list_complete:true})}};
  const call=(path,options)=>worker.fetch(new Request("https://example.test"+path,options),env,ctx);
  const route="/api/blocktok/v1/private-ticket-queue";
  const options={headers:{Authorization:"Bearer queue-secret"}};
  assert.equal((await call(route)).status,401);
  assert.deepEqual(await (await call(route,options)).json(),{ids:[],cursor:null});
  const data={schema:2,blocktok:"1.2.1",tiktok:"48.1.0",ios:"27.2.1",events:[[0,"miss","observed",1,[]]]};
  const sent=await call("/api/blocktok/v1/reports",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  assert.equal(sent.status,201); const {id}=await sent.json(); await Promise.all(pending);
  assert.deepEqual(await (await call(route,options)).json(),{ids:[id],cursor:null});
  assert.equal((await call("/blocktok/inbox/"+id,options)).status,401);
  env.ISSUE_QUEUE_KEY="public-queue-secret";
  const publicRead={headers:{Authorization:"Bearer public-queue-secret"}};
  assert.equal((await call(route,publicRead)).status,401);
  assert.equal((await call("/blocktok/inbox/"+id,publicRead)).status,401);
  const publicQueue=await (await call("/api/blocktok/v1/ticket-queue",publicRead)).json();
  assert.equal(publicQueue.ids.length,1);
  assert.match(publicQueue.ids[0],/^[a-f0-9]{64}$/);
  assert.deepEqual(publicQueue.versions,{[publicQueue.ids[0]]:"1.2.1"});
  assert.equal(JSON.stringify(publicQueue).includes(id),false);
});

test("Cloudflare creates the issue after durable enqueue without posting the report", async t=>{
  const effects=[], promises=[];
  const env={ISSUE_QUEUE_KEY:"queue-key",GITHUB_ISSUE_CREATE_TOKEN:"synthetic-token",
    REPORT_LIMIT:{limit:async ({key})=>{effects.push(key.startsWith("report:")?"intake":"create-limit");return {success:true};}},
    REPORTS:{put:async key=>{effects.push(key.startsWith("report:")?"store":key.startsWith("direct-ticket:")?"direct-record":key.startsWith("direct-ticket-result:")?"result":"queue");}}};
  const ctx={waitUntil:p=>promises.push(p)};
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    assert.deepEqual(effects,["intake","store","direct-record","create-limit"]);
    assert.equal(url,"https://api.github.com/repos/itschase/BlockTok/issues");
    assert.equal(opts.redirect,"manual");
    const issue=JSON.parse(opts.body);
    assert.match(issue.title,/^BlockTok 1\.2\.1 diagnostic \([a-f0-9]{12}\)$/);
    assert.deepEqual([issue.assignees,issue.labels,issue.type,issue.status],[["itschase"],["bug"],"Bug","Todo"]);
    assert.ok(!issue.body.includes("/inbox")&&!issue.body.includes("48.1.0")&&!issue.body.includes("observed"));
    effects.push("create");
    return Response.json({number:1},{status:201});
  });
  const post=()=>worker.fetch(new Request("https://example.test/api/blocktok/v1/reports",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({schema:2,blocktok:"1.2.1",tiktok:"48.1.0",ios:"27.2",events:[[1,"miss","observed",0,[]]]})
  }),env,ctx);
  assert.equal((await post()).status,201);
  await Promise.all(promises);
  assert.deepEqual(effects,["intake","store","direct-record","create-limit","create","result"]);
  env.GITHUB_ISSUE_CREATE_TOKEN="";
  effects.length=0;
  assert.equal((await post()).status,201);
  await Promise.all(promises);
  assert.deepEqual(effects,["intake","store","queue"]);
});

test("an explicitly public report embeds all events in the GitHub issue",async t=>{
  const reports=new Map(), posts=[], pending=[];
  const env={GITHUB_ISSUE_CREATE_TOKEN:"local-test",REPORT_LIMIT:{limit:async()=>({success:true})},
    REPORTS:{put:async(key,value,options)=>reports.set(key,{value,options})}};
  const ctx={waitUntil:p=>pending.push(p)};
  const send=(report,visibility)=>worker.fetch(new Request("https://example.test/api/blocktok/v1/reports",{
    method:"POST",headers:{"Content-Type":"application/json","BlockTok-Report-Visibility":visibility},body:JSON.stringify(report)
  }),env,ctx);
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    posts.push({url,body:JSON.parse(opts.body)});
    return Response.json({number:14},{status:201});
  });
  const report={schema:2,blocktok:"1.2.1",tiktok:"48.1.0",ios:"27.2.1",
    events:[
      [0,"external","requested",1,["LIVE labels: v1 r1 h1 prior0 b0","App image UUID: 11111111-1111-1111-1111-111111111111","App call site: f2 +0x1234"]],
      [1,"block","success",18,[]],
      [2,"external","requested",2,["LIVE labels: v2 r3 h4 prior1 b18","GBLStreamMediaCoverView"]],
      [3,"external","success",1,["External open accepted by iOS"]],
      [4,"external","success",2,["External open accepted by iOS"]],
      [5,"interruption","window_key",3,["OECTuringPresentView"]],
      [6,"external","observed",1,["URL route: x-safari-https","Universal-link-only option: not supplied","No observed synchronous touch dispatch","Platform frame: f4 UIKitCore +0x1234 -[UIWindow sendEvent:]"]],
      ...Array.from({length:593},(_,i)=>[i+7,"miss","observed",i,["UI class: TestController"+i,"Native selector: exampleSelector:","Shop signal absent"]])
    ]};
  assert.equal((await send(report,"unknown")).status,400);
  assert.equal(reports.size,0);
  assert.equal((await send({...report,events:[[0,"external","observed",1,["URL route: https://private.invalid/?token=secret"]]]},"public-github-v1")).status,400);
  const res=await send(report,"public-github-v1");
  const {id}=await res.json(); await Promise.all(pending);
  assert.equal(res.status,201);
  assert.equal(posts.length,2);
  assert.match(posts[0].body.title,/^BlockTok 1\.2\.1 diagnostic/);
  assert.match(posts[1].url,/\/issues\/14\/comments$/);
  const bodies=posts.map(({body},i)=>{
    assert.match(body.body,new RegExp("part "+(i+1)+" of "+posts.length));
    assert.ok(!body.body.includes(id));
    return readVisibleIssueLog(body.body);
  });
  assert.deepEqual({...bodies[0],events:bodies.flatMap(p=>p.events)},report);
  assert.deepEqual(JSON.parse(reports.get("direct-ticket-log:"+id).value),{issue:14,posted:2,total:2});
  assert.equal(reports.get("report:"+id).options.expirationTtl,604800);
});

test("a session opens one issue and appends only through its capability",async t=>{
  const storage=new Map(), posts=[];
  const env={BLOCKTOK_AUTO_LOG_BUILDS:"1.2.51:2",GITHUB_ISSUE_CREATE_TOKEN:"local-test",REPORT_LIMIT:{limit:async()=>({success:true})},
    REPORTS:{get:async k=>storage.get(k)??null,put:async(k,v)=>storage.set(k,v),delete:async k=>storage.delete(k)}};
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    posts.push({url,body:JSON.parse(opts.body)});
    return Response.json({number:42},{status:201});
  });
  const token=crypto.randomUUID();
  const send=(method,key,events,visibility="public-session-v1")=>worker.fetch(new Request("https://example.test/api/blocktok/v1/session",{
    method,headers:{"Content-Type":"application/json","BlockTok-Session":key,"BlockTok-Report-Visibility":visibility,"BlockTok-Preview":"2"},
    body:JSON.stringify({schema:2,blocktok:"1.2.51",tiktok:"48.1.0",ios:"27.2.1",events})
  }),env,{});
  const opening=[[0,"interruption","observed",0,[]]];
  const handoff=[[42,"external","observed",1,["URL route: x-safari-https","No observed synchronous touch dispatch"]]];
  assert.equal((await send("POST",token,opening,"")).status,400);
  assert.equal((await send("POST",token,opening,"public-github-v1")).status,400);
  assert.equal((await send("POST","------------------------------------",opening)).status,400);
  assert.equal(posts.length,0);
  assert.equal((await send("PATCH",crypto.randomUUID(),handoff)).status,404);
  assert.equal((await send("POST",token,opening)).status,201);
  assert.equal((await send("POST",token,opening)).status,200);
  assert.equal((await send("PATCH",token,handoff)).status,200);
  assert.equal(posts.length,2);
  assert.match(posts[1].url,/\/42\/comments$/);
  const meta={schema:2,blocktok:"1.2.51",tiktok:"48.1.0",ios:"27.2.1"};
  assert.deepEqual(readVisibleIssueLog(posts[0].body.body),{...meta,events:opening});
  assert.deepEqual(readVisibleIssueLog(posts[1].body.body),{...meta,events:handoff});
  assert.ok(posts.every(post=>!JSON.stringify(post).includes(token)));
  assert.equal((await send("POST",crypto.randomUUID(),opening)).status,201);
  assert.equal(posts.length,3);
});

test("session chunks preserve long rows and all fields under the formatted byte limit",async t=>{
  const storage=new Map(), posts=[];
  const env={BLOCKTOK_AUTO_LOG_BUILDS:"1.2.51:2",GITHUB_ISSUE_CREATE_TOKEN:"local-test",REPORT_LIMIT:{limit:async()=>({success:true})},
    REPORTS:{get:async k=>storage.get(k)??null,put:async(k,v)=>storage.set(k,v),delete:async k=>storage.delete(k)}};
  t.mock.method(globalThis,"fetch",async (url,{body})=>{
    posts.push({url,...JSON.parse(body)});
    return Response.json({number:15},{status:201});
  });
  const token=crypto.randomUUID();
  const event=Array.from({length:14},(_,i)=>"Platform frame: f4 Fixture +0x1 -[Fixture "+String.fromCharCode(65+i).repeat(275)+":]");
  const report={schema:2,blocktok:"1.2.51",tiktok:"48.1.0",ios:"27.2.1",
    events:Array.from({length:25},(_,i)=>[i+1,"external","observed",i,event])};
  const send=(method,report)=>worker.fetch(new Request("https://example.test/api/blocktok/v1/session",{
    method,headers:{"Content-Type":"application/json","BlockTok-Session":token,"BlockTok-Report-Visibility":"public-session-v1","BlockTok-Preview":"2"},
    body:JSON.stringify(report)
  }),env,{});
  const first={schema:1,blocktok:"1.2.51",tiktok:"48.1.0",ios:"27.2.1",events:[[0,"miss","observed",0]]};
  assert.equal((await send("POST",first)).status,201);
  assert.deepEqual(readVisibleIssueLog(posts.shift().body),first);
  assert.equal((await send("PATCH",report)).status,200);
  assert.ok(posts.length>=3);
  assert.ok(posts.every(part=>part.url.endsWith("/issues/15/comments")&&!part.body.includes(token)));
  const parts=posts.map(({body})=>readVisibleIssueLog(body));
  assert.deepEqual({...parts[0],events:parts.flatMap(part=>part.events)},report);
});

const testPreview=(tag,versionHash="a".repeat(64))=>{
  const root="https://github.com/itschase/BlockTok/releases";
  return {draft:false,prerelease:true,tag_name:tag,html_url:root+"/tag/"+tag,
    assets:[["BlockTok.dylib",2000,versionHash],["SHA256.txt",81,"b".repeat(64)]].map(([name,size,sha])=>({
      name,size,state:"uploaded",digest:"sha256:"+sha,browser_download_url:root+"/download/"+tag+"/"+name
    }))};
};
const previewRoute="https://example.test/api/blocktok/v1/update/preview";
const noDiagnosticBindings=()=>new Proxy({},{
  get(_object,name){throw new Error("preview unexpectedly accessed "+String(name));}
});
test("existing preview clients get only the highest verified preview and its official assets",async t=>{
  const expected=testPreview("v1.20.5-preview.15","c".repeat(64));
  const stable={...testPreview("v2.0.0-preview.99"),tag_name:"v2.0.0",prerelease:false};
  const draft={...testPreview("v9.0.0-preview.19"),draft:true};
  const spoof={...testPreview("v02.30.9-preview.999")};
  const lower=[testPreview("v1.20.5-preview.9"),testPreview("v1.9.99-preview.150")];
  const get=t.mock.method(globalThis,"fetch",async (url,options)=>{
    assert.equal(url,"https://api.github.com/repos/itschase/BlockTok/releases?per_page=10");
    assert.equal(options.method,"GET");
    assert.equal(options.redirect,"manual");
    assert.ok(!new Headers(options.headers).has("Authorization"));
    assert.ok(!new Headers(options.headers).has("Cookie"));
    return Response.json([...lower,stable,expected,spoof,draft]);
  });
  const req=new Request(previewRoute+"?distract=123",{headers:{authorization:"Bearer ignored",cookie:"ignored=sensitive"}});
  const resp=await worker.fetch(req,noDiagnosticBindings(),{});
  assert.equal(resp.status,200);
  assert.equal(resp.headers.get("Cache-Control"),"no-store");
  assert.deepEqual(await resp.json(),{preview:{draft:false,prerelease:true,tag_name:expected.tag_name,
    html_url:expected.html_url,preview_build:15,sha256:"c".repeat(64),
    assets:expected.assets.map(({digest,...asset})=>asset)}});
  assert.equal((await worker.fetch(new Request(previewRoute,{method:"POST"}),noDiagnosticBindings(),{})).status,404);
  assert.equal(get.mock.callCount(),1);
});
test("preview feed returns null only for a verified empty candidate set and never offers malformed downloads",async t=>{
  let response;
  t.mock.method(globalThis,"fetch",async()=>response());
  const get=()=>worker.fetch(new Request(previewRoute),noDiagnosticBindings(),{});
  const candidates=[{...testPreview("v1.39.0-preview.3"),prerelease:false,tag_name:"v1.39.0"},
    testPreview("v1.3.1-beta.9")];
  response=()=>Response.json(candidates);
  assert.deepEqual(await (await get()).json(),{preview:null});
  const lower=testPreview("v1.3.2-preview.2");
  const incomplete=testPreview("v1.3.2-preview.3");
  const badReleases=[
    [null],{unexpected:true},
    [lower,lower],
    [lower,{...testPreview("v1.3.2-preview.3"),html_url:"https://other.example/releases/tag/v1.3.2-preview.3"}],
    ...[
      asset=>({...asset,browser_download_url:asset.browser_download_url.replace("github.com","github.com.evil.test")}),
      asset=>({...asset,digest:"sha1:123"}),
      asset=>({...asset,size:9_000_000}),
      asset=>({...asset,state:"new"})
    ].map(fn=>{
      const next=testPreview("v1.3.2-preview.3");
      return [lower,{...next,assets:[fn(next.assets[0]),next.assets[1]]}];
    }),
    [lower,{...incomplete,assets:incomplete.assets.slice(0,1)}],
    [...Array.from({length:11},()=>lower)]
  ];
  for(const releases of badReleases){
    response=()=>Response.json(releases);
    assert.deepEqual(await (await get()).json(),{error:"preview_unavailable"});
  }
  for(const status of [302,404]){
    response=()=>new Response("upstream failure",{status});
    assert.equal((await get()).status,503);
  }
  response=()=>new Response(" ".repeat(512*1024+1));
  assert.equal((await get()).status,503);
  for(const status of [403,429,502]){
    response=()=>new Response(null,{status});
    assert.equal((await get()).status,503);
  }
  response=()=>Response.json([testPreview("v1.2.5-preview.12")]);
  assert.deepEqual(await (await get()).json(),{preview:null});
  response=()=>Response.json([testPreview("v1.2.5-preview.12"),testPreview("v1.2.73-preview.1")]);
  assert.equal((await (await get()).json()).preview.tag_name,"v1.2.73-preview.1");
});
test("preview feed briefly caches only successful edge results",async t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,"caches"), entries=new Map(), pending=[];
  const cache={
    match:async key=>entries.get(key.url)?.clone(),
    put:async (key,value)=>{
      assert.equal(value.status,200);
      assert.equal(value.headers.get("Cache-Control"),"public, max-age=120");
      entries.set(key.url,value);
    }
  };
  Object.defineProperty(globalThis,"caches",{configurable:true,value:{default:cache}});
  t.after(()=>original?Object.defineProperty(globalThis,"caches",original):Reflect.deleteProperty(globalThis,"caches"));
  let ready=false;
  const get=t.mock.method(globalThis,"fetch",async()=>ready?Response.json([]):new Response(null,{status:429}));
  const call=(suffix="")=>worker.fetch(new Request(previewRoute+suffix),noDiagnosticBindings(),{waitUntil:p=>pending.push(p)});
  const unavailable=await call();
  assert.equal(unavailable.status,503);
  assert.equal(entries.size,0);
  ready=true;
  assert.deepEqual(await (await call("?first")).json(),{preview:null});
  await Promise.all(pending);
  ready=false;
  const cached=await call("?second");
  assert.equal(cached.headers.get("Cache-Control"),"no-store");
  assert.deepEqual(await cached.json(),{preview:null});
  assert.equal(get.mock.callCount(),2);
});

const policyRoute="https://example.test/api/blocktok/v1/policy";

test("policy is no-store, exact-version and remains actionable if update lookup fails",async t=>{
  t.mock.method(globalThis,"fetch",async()=>Response.json({}, {status:500}));
  const get=(query,env={})=>worker.fetch(new Request(policyRoute+"?"+query),env,{});
  const accepted=await get("version=1.2.51&preview=2",{BLOCKTOK_AUTO_LOG_BUILDS:"1.2.51:2"});
  assert.equal((await (await get("version=1.2.51&preview=2")).json()).collectLogs,false);
  assert.equal(accepted.headers.get("Cache-Control"),"no-store");
  assert.deepEqual({...await accepted.json(),update:null},{schema:1,version:"1.2.51",preview:2,collectLogs:true,update:null});
  for(const query of ["version=1.2.6&preview=0","version=1.2.51&preview=0","version=1.2.51&preview=1"])
    assert.equal((await (await get(query)).json()).collectLogs,false);
  for(const query of ["version=1.2.51","version=1.02.51&preview=2","version=1.2.51&preview=02",
      "version=1.2.51&version=1.2.51&preview=2","version=1.2.51&preview=2&extra=unused"])
    assert.equal((await get(query)).status,400);
  assert.equal((await (await get("version=1.2.51&preview=2",{BLOCKTOK_AUTO_LOG_BUILDS:""})).json()).collectLogs,false);
  assert.equal((await (await get("version=1.2.51&preview=2",{BLOCKTOK_AUTO_LOG_BUILDS:"1.2.51:2, broken"})).json()).collectLogs,false);
  assert.equal((await (await get("version=1.2.55&preview=0",{BLOCKTOK_AUTO_LOG_BUILDS:"1.2.51:2, 1.2.55:0"})).json()).collectLogs,true);
});

test("policy returns only verified update metadata for its channel",async t=>{
  const stable={...testPreview("v1.2.60"),prerelease:false};
  const preview=testPreview("v1.2.70-preview.3");
  let dataOkay=true;
  t.mock.method(globalThis,"fetch",async(url,opts)=>{
    assert.equal(opts.redirect,"manual");
    assert.equal(opts.headers.Authorization,undefined);
    assert.equal(opts.headers.Cookie,undefined);
    if(url.endsWith("/latest"))return Response.json(dataOkay?stable:{...stable,html_url:"https://other.invalid/"});
    assert.equal(url,"https://api.github.com/repos/itschase/BlockTok/releases?per_page=10");
    return Response.json([stable,preview]);
  });
  const get=async p=>(await (await worker.fetch(new Request(policyRoute+"?version=1.2.51&preview="+p,
    {headers:{Authorization:"Bearer ignored",Cookie:"test=ignored"}}),{},{})).json()).update;
  const st=await get(0), pr=await get(2);
  assert.deepEqual([st.tag_name,st.prerelease,st.preview_build,st.sha256],[stable.tag_name,false,0,"a".repeat(64)]);
  assert.deepEqual([pr.tag_name,pr.prerelease,pr.preview_build,pr.sha256],[preview.tag_name,true,3,"a".repeat(64)]);
  dataOkay=false;
  assert.equal(await get(0),null);
});

test("a managed stable release is eligible by default, while explicit off wins", async t=>{
  const tag="v2.4.9";
  const preview=testPreview("v2.4.9-preview.1");
  const release={...preview,tag_name:tag,prerelease:false,
    html_url:preview.html_url.replace("v2.4.9-preview.1",tag),
    assets:preview.assets.map(asset=>({...asset,browser_download_url:asset.browser_download_url.replace("v2.4.9-preview.1",tag)}))};
  let lookupOk=true;
  t.mock.method(globalThis,"fetch",async (url, init)=>{
    assert.equal(url,"https://api.github.com/repos/itschase/BlockTok/releases/latest");
    assert.equal(init.redirect,"manual");
    assert.equal(new Headers(init.headers).get("Authorization"),"Bearer test-repo-token");
    assert.equal(new Headers(init.headers).has("Cookie"),false);
    return lookupOk?Response.json(release):new Response(null,{status:429});
  });
  const policy={allowlist:["1.2.72:0"],denied:[],channels:{stable:"latest",preview:"off"}};
  const query=(version,preview=0)=>worker.fetch(new Request("https://example.test/api/blocktok/v1/policy?version="+version+"&preview="+preview,{headers:{Authorization:"Bearer ignored",Cookie:"ignored=1"}}),{BLOCKTOK_MANAGED_POLICY:policy,GITHUB_ISSUE_CREATE_TOKEN:"test-repo-token"},{});
  const get=async(...args)=>(await query(...args)).json();
  assert.equal((await get("2.4.9")).collectLogs,true);
  assert.equal((await get("2.4.9",1)).collectLogs,false);
  assert.equal((await get("1.2.72")).collectLogs,true);
  policy.denied=["2.4.9:0"];
  const blocked=await get("2.4.9");
  assert.equal(blocked.update.tag_name,tag);
  assert.equal(blocked.collectLogs,false);
  policy.denied=[];
  lookupOk=false;
  const unavailable=await query("2.4.9");
  assert.equal(unavailable.status,503);
  assert.equal(unavailable.headers.get("Retry-After"),"30");
  assert.deepEqual(await unavailable.json(),{error:"policy_unavailable"});
  assert.equal((await get("1.2.72")).collectLogs,true);
  policy.denied=["2.4.9:0"];
  assert.equal((await get("2.4.9")).collectLogs,false);
});
test("sessions reject disabled and legacy builds before durable storage or issue creation",async t=>{
  const env={BLOCKTOK_AUTO_LOG_BUILDS:"1.2.72:0",GITHUB_ISSUE_CREATE_TOKEN:"synthetic-token",REPORT_LIMIT:{limit:async()=>({success:true})},
    get REPORTS(){throw new Error("disabled request must never touch storage");}};
  t.mock.method(globalThis,"fetch",async()=>{throw new Error("disabled request must never open a ticket");});
  const token=crypto.randomUUID();
  const send=async(method,version,preview)=>{
    const headers={"Content-Type":"application/json","BlockTok-Report-Visibility":"public-session-v1","BlockTok-Session":token};
    if(preview!==null)headers["BlockTok-Preview"]=preview;
    return worker.fetch(new Request("https://example.test/api/blocktok/v1/session",{method,headers,
      body:JSON.stringify({schema:1,blocktok:version,tiktok:"48.1.0",ios:"27.2.1",events:[[0,"miss","observed",0]]})
    }),env,{});
  };
  for(const method of ["POST","PATCH"])for(const [version,preview] of [["1.2.6",null],["1.2.51","1"],["1.2.51","02"],["1.2.51","0"],["1.2.51","2"],["1.2.71","0"],["1.2.72","1"]]){
    const response=await send(method,version,preview);
    assert.equal(response.status,403);
    assert.deepEqual(await response.json(),{error:"automatic_logging_disabled"});
  }
  env.BLOCKTOK_AUTO_LOG_BUILDS="";
  assert.equal((await send("PATCH","1.2.51","2")).status,403);
});

test("only newer versions proved by successful owned iOS CI may auto-register", async t=>{
  const tag="v1.3.2", p=testPreview("v1.3.2-preview.1");
  const stable={...p,tag_name:tag,prerelease:false,html_url:p.html_url.replace("v1.3.2-preview.1",tag),
    assets:p.assets.map(a=>({...a,browser_download_url:a.browser_download_url.replace("v1.3.2-preview.1",tag)}))};
  const sha="a".repeat(40),foreign="b".repeat(40);
  const owned={status:"completed",conclusion:"success",event:"pull_request",head_repository:{full_name:"itschase/BlockTok"},
    repository:{full_name:"itschase/BlockTok"},path:".github/workflows/build.yml",head_sha:sha,updated_at:new Date().toISOString()};
  let catalogCalls=0;
  t.mock.method(globalThis,"fetch",async (url,init)=>{
    assert.equal(init.redirect,"manual");
    if(url.endsWith("/releases/latest"))return Response.json(stable);
    if(url.includes("/actions/workflows/build.yml/runs?")){
      catalogCalls++;
      return Response.json({workflow_runs:[owned,{...owned,head_sha:foreign,head_repository:{full_name:"fork/BlockTok"}}]});
    }
    assert.equal(url,"https://api.github.com/repos/itschase/BlockTok/contents/VERSION?ref="+sha);
    return Response.json({path:"VERSION",size:6,encoding:"base64",content:btoa("1.3.3\n")});
  });
  const state={allowlist:["1.3.0:0"],denied:["1.3.4:0"],channels:{stable:"latest",preview:"off"}};
  const writes=[];
  let denyAtWrite=false;
  const env={BLOCKTOK_MANAGED_POLICY:state,
    BLOCKTOK_REGISTER_VERIFIED_TEST:async(t,pair)=>{
      writes.push([t,pair]);
      if(denyAtWrite)return {...state,denied:[...state.denied,pair]};
      state.allowlist.push(pair);return state;
    }};
  const get=async(v,p=0)=>(await worker.fetch(new Request(policyRoute+"?version="+v+"&preview="+p),env,{})).json();
  assert.equal((await get("1.3.2")).collectLogs,true);
  assert.equal((await get("1.3.0")).collectLogs,true);
  assert.equal((await get("1.3.1")).collectLogs,false);
  assert.equal((await get("1.3.4")).collectLogs,false);
  assert.deepEqual(writes,[]);
  assert.equal((await get("99.99.99")).collectLogs,false);
  assert.equal((await get("1.3.3",1)).collectLogs,false);
  assert.equal((await get("1.3.3")).collectLogs,true);
  assert.equal((await get("1.3.3")).collectLogs,true);
  assert.deepEqual(writes,[["v1.3.3","1.3.3:0"]]);
  assert.equal(catalogCalls,1);
  state.allowlist.pop();
  denyAtWrite=true;
  assert.equal((await get("1.3.3")).collectLogs,false);
});
