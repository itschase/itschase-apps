import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";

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
    [200, "external", "visible", 7, ["Native LIVE stream cover cleared"]]] };
  assert.equal((await submit(detailed)).status, 201);
  detailed.events[0][4].push("https://example.invalid/private");
  assert.equal((await submit(detailed)).status, 400);
});

test("only explicit public reports are put in the publication queue", async () => {
  const entries = [];
  const env = { REPORT_LIMIT: { limit: async () => ({success:true}) }, REPORTS: {
    put: async (key, value, opts) => entries.push({key, record:key.startsWith("report:") ? JSON.parse(value) : value, ...opts})
  }};
  const post = (report)=>worker.fetch(new Request("https://example.test/api/blocktok/v1/reports",{
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(report)
  }),env);
  const sample={schema:2,blocktok:"1.2.1",tiktok:"48.1.0",ios:"27.2.1",events:[[21,"miss","observed",0,["Shop signal absent"]]]};
  assert.equal((await post(sample)).status,201);
  assert.equal(entries[0].metadata.publication,undefined);
  assert.equal(entries[0].expirationTtl,604800);
  assert.equal((await post({...sample,schema:3})).status,400);
  assert.equal((await post({...sample,publication:"github_public"})).status,400);
  assert.equal((await post({...sample,schema:3,publication:"github_public",events:[[0,"miss","observed",0,["UI class: synthetic"]]]})).status,400);
  assert.equal((await post({...sample,schema:3,publication:"github_public"})).status,201);
  assert.equal(entries[1].metadata.publication,"github_public");
  assert.equal(entries[1].expirationTtl,604800);
  assert.equal(entries[2].key,"public-issue:"+entries[1].record.id);
  assert.equal(entries[2].expirationTtl,604800);
  env.ISSUE_QUEUE_KEY="synthetic-queue-key";
  env.REVIEW_KEY="synthetic-review-key";
  env.REPORTS.list=async ({prefix})=>({keys:entries.filter(x=>x.key.startsWith(prefix)).map(x=>({name:x.key})),list_complete:true});
  env.REPORTS.get=async key=>entries.find(x=>x.key===key)?.record ?? null;
  const queue=(token,id)=>worker.fetch(new Request("https://example.test/api/blocktok/v1/public-issue-queue"+(id?"?id="+id:""),
    {headers:{Authorization:"Bearer "+token}}),env);
  assert.equal((await queue(env.REVIEW_KEY)).status,401);
  assert.equal((await queue(env.ISSUE_QUEUE_KEY,entries[0].record.id)).status,404);
  assert.deepEqual(await (await queue(env.ISSUE_QUEUE_KEY)).json(),{ids:[entries[1].record.id],cursor:null});
  assert.equal((await (await queue(env.ISSUE_QUEUE_KEY,entries[1].record.id)).json()).report.publication,"github_public");
  const inbox=await worker.fetch(new Request("https://example.test/blocktok/inbox/"+entries[0].record.id,
    {headers:{Authorization:"Bearer "+env.ISSUE_QUEUE_KEY}}),env);
  assert.equal(inbox.status,401);
});
