import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.mjs";

test("only the invite can submit, and only a distinct review key can read", async () => {
  const records = new Map();
  const env = {
    REPORT_INVITE: "test-invite", REVIEW_KEY: "test-review",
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
  const submit = (value, token = "test-invite") => call("/api/blocktok/v1/reports", {
    method: "POST", headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: typeof value === "string" ? value : JSON.stringify(value)
  });
  assert.equal((await submit(body, "test-review")).status, 401);
  assert.equal((await submit({ ...body, privateText: "synthetic" })).status, 400);
  assert.equal((await submit({ ...body, events: [[100, "live", "@synthetic", 0]] })).status, 400);
  assert.equal((await submit(" ".repeat(33000))).status, 413);
  const created = await submit(body);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.equal((await call("/blocktok/inbox/" + id)).status, 401);
  assert.equal((await call("/blocktok/inbox/" + id, { headers: { Authorization: "Bearer test-invite" } })).status, 401);
  const review = { headers: { Authorization: "Bearer test-review" } };
  assert.deepEqual((await (await call("/blocktok/inbox/" + id, review)).json()).report, body);
  assert.equal((await (await call("/blocktok/inbox", review)).json()).reports[0].id, id);
  assert.equal((await call("/blocktok/inbox/", { headers: { Authorization: "Basic " + btoa("reviewer:test-review"), Accept: "text/html" } })).status, 200);
});
