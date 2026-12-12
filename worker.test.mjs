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
  const env={GITHUB_ISSUE_CREATE_TOKEN:"local-test",REPORT_LIMIT:{limit:async()=>({success:true})},
    REPORTS:{get:async k=>storage.get(k)??null,put:async(k,v)=>storage.set(k,v),delete:async k=>storage.delete(k)}};
  t.mock.method(globalThis,"fetch",async (url,opts)=>{
    posts.push({url,body:JSON.parse(opts.body)});
    return Response.json({number:42},{status:201});
  });
  const token=crypto.randomUUID();
  const send=(method,key,events,visibility="public-session-v1")=>worker.fetch(new Request("https://example.test/api/blocktok/v1/session",{
    method,headers:{"Content-Type":"application/json","BlockTok-Session":key,"BlockTok-Report-Visibility":visibility},
    body:JSON.stringify({schema:2,blocktok:"1.2.3",tiktok:"48.1.0",ios:"27.2.1",events})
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
  const meta={schema:2,blocktok:"1.2.3",tiktok:"48.1.0",ios:"27.2.1"};
  assert.deepEqual(readVisibleIssueLog(posts[0].body.body),{...meta,events:opening});
  assert.deepEqual(readVisibleIssueLog(posts[1].body.body),{...meta,events:handoff});
  assert.ok(posts.every(post=>!JSON.stringify(post).includes(token)));
  assert.equal((await send("POST",crypto.randomUUID(),opening)).status,201);
  assert.equal(posts.length,3);
});

test("session chunks preserve long rows and all fields under the formatted byte limit",async t=>{
  const storage=new Map(), posts=[];
  const env={GITHUB_ISSUE_CREATE_TOKEN:"local-test",REPORT_LIMIT:{limit:async()=>({success:true})},
    REPORTS:{get:async k=>storage.get(k)??null,put:async(k,v)=>storage.set(k,v),delete:async k=>storage.delete(k)}};
  t.mock.method(globalThis,"fetch",async (url,{body})=>{
    posts.push({url,...JSON.parse(body)});
    return Response.json({number:15},{status:201});
  });
  const token=crypto.randomUUID();
  const event=Array.from({length:14},(_,i)=>"Platform frame: f4 Fixture +0x1 -[Fixture "+String.fromCharCode(65+i).repeat(275)+":]");
  const report={schema:2,blocktok:"1.2.3",tiktok:"48.1.0",ios:"27.2.1",
    events:Array.from({length:25},(_,i)=>[i+1,"external","observed",i,event])};
  const send=(method,report)=>worker.fetch(new Request("https://example.test/api/blocktok/v1/session",{
    method,headers:{"Content-Type":"application/json","BlockTok-Session":token,"BlockTok-Report-Visibility":"public-session-v1"},
    body:JSON.stringify(report)
  }),env,{});
  const first={schema:1,blocktok:"1.2.3",tiktok:"48.1.0",ios:"27.2.1",events:[[0,"miss","observed",0]]};
  assert.equal((await send("POST",first)).status,201);
  assert.deepEqual(readVisibleIssueLog(posts.shift().body),first);
  assert.equal((await send("PATCH",report)).status,200);
  assert.ok(posts.length>=3);
  assert.ok(posts.every(part=>part.url.endsWith("/issues/15/comments")&&!part.body.includes(token)));
  const parts=posts.map(({body})=>readVisibleIssueLog(body));
  assert.deepEqual({...parts[0],events:parts.flatMap(part=>part.events)},report);
});
