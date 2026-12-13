import test from "node:test";
import assert from "node:assert/strict";
import { valid, normalize, webhook } from "../server/notify";
import {
  initial,
  events,
  render,
  sample,
  variables,
  matches,
  standard,
} from "../shared/notifiers";
test("Existing queue names and source identity are preserved", () => {
  const config = initial();
  assert.ok(valid(config, []));
  for (const p of config.projects) {
    assert.equal(p.edit, true);
    assert.equal(p.enabled, false);
    for (const event of events) assert.equal(p.routes[event].on, true);
  }
  assert.equal(config.projects[2].branch, "master");
  for (const [index, queue] of [
    "apps",
    "emotedepot",
    "everfall",
    "intendant",
  ].entries()) {
    const p = config.projects[index];
    for (const event of events) {
      const e = {
        type: "cf.workersBuilds.worker.build." + event,
        metadata: { accountId: "owner" },
        source: { type: "workersBuilds.worker", workerName: p.worker },
        payload: {
          buildUuid: "123",
          buildTriggerMetadata: { branch: "main", commitHash: "accb123" },
        },
      };
      assert.equal(
        normalize(queue + "-build-alerts", e, "owner")?.event,
        event,
      );
      assert.equal(normalize("other-build-alerts", e, "owner"), undefined);
      assert.equal(normalize(queue + "-build-alerts", e, "other"), undefined);
    }
  }
});
test("Branch matching and safe Discord destinations", () => {
  assert.ok(matches("main,release/*", "release/1.0"));
  assert.ok(!matches("main", "main2"));
  assert.ok(!matches("", "main"));
  for (const url of [
    "https://discord.com.evil.test/api/webhooks/123/xyz",
    "https://discord.com/api/webhooks/12345678901234567/abc?redirect=1",
    "http://127.0.0.1",
  ])
    assert.throws(() => webhook(url));
});
test("Scoped overrides, defaults and mentions", () => {
  const p = initial().projects[0];
  p.sender = "{{project.name}} · {{custom.team}}";
  p.vars.team = "Apps";
  const m = render(
    {
      ...standard,
      description: '{{custom.missing | default:"none"}} @everyone',
    },
    variables(p, sample(p, "failed"), { team: "Global" }),
  );
  assert.equal(m.username, "Apps · Apps");
  assert.equal(m.embeds[0].description, "none @everyone");
  assert.deepEqual(m.allowed_mentions.parse, []);
});
test("Bad routing cannot displace the active configuration", () => {
  const c = initial();
  c.projects[0].enabled = true;
  assert.ok(!valid(c, []));
  c.projects[0].enabled = false;
  c.templates.push(c.templates[0]);
  assert.ok(!valid(c, []));
});
