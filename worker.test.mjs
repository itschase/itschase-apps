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

test("preview update is empty until configured and pins exact GitHub payloads", async () => {
  const url = "https://example.test/api/blocktok/v1/update/preview";
  const call = (env,method="GET")=>worker.fetch(new Request(url,{method}),env);
  assert.deepEqual(await (await call({})).json(), {preview:null});
  const spec={version:"1.2.1",build:23,binarySize:512000,checksumSize:80,sha256:"a".repeat(64),url:"https://other.test/payload"};
  const binding=(x)=>({BLOCKTOK_PREVIEW:JSON.stringify(x)});
  const ok=await call(binding(spec));
  assert.equal(ok.headers.get("Cache-Control"),"no-store");
  const {preview}=await ok.json();
  assert.equal(preview.tag_name,"v1.2.1-preview.23");
  assert.equal(preview.sha256,spec.sha256);
  assert.equal(preview.assets[0].browser_download_url,
    "https://github.com/itschase/BlockTok/releases/download/v1.2.1-preview.23/BlockTok.dylib");
  for (const bad of [null,{...spec,build:0},{...spec,version:"1.02.1"},{...spec,sha256:"invalid"},{...spec,binarySize:9000000}])
    assert.equal((await call(binding(bad))).status,503);
  assert.equal((await call(binding(spec),"POST")).status,404);
});
