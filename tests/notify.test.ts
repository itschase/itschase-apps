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
    assert.equal(p.edit, false);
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

test("Build status overrides are per-event and do not change routing", () => {
  const c = initial();
  c.statuses = { failed: { emoji: "<:broken:12345678901234567>", label: "Needs attention", color: "#cc3344" } };
  assert.ok(valid(c, []));
  for (const p of c.projects) {
    const vars = variables(p, sample(p, "failed"), {}, "", false, c.statuses);
    assert.equal(vars["build.status_emoji"], "<:broken:12345678901234567>");
    assert.equal(vars["build.status"], "Needs attention");
    assert.equal(vars["notification.event"], "build.failed");
    assert.equal(variables(p, sample(p, "started"), {}, "", false, c.statuses)["build.status_emoji"], "🟡");
  }
  c.statuses.failed = { emoji: "<@12345678901234567>" };
  assert.equal(valid(c, []), false);
  c.statuses.failed = { color: "oops" };
  assert.equal(valid(c, []), false);
  c.statuses.failed = { emoji: "🚦" };
  assert.equal(valid(c, []), true);
  delete c.statuses.failed;
  const p = c.projects[0];
  assert.equal(variables(p, sample(p, "failed"), {}, "", false, c.statuses)["build.status_emoji"], "❌");
});

test("Discord status icons use the selected emoji for every project and event", () => {
  const config = initial();
  const statuses = Object.fromEntries(events.map((event, index) => [
    event, { emoji: "<:status_" + index + ":1234567890123456" + index + ">" },
  ]));
  for (const p of config.projects) {
    for (const [index, event] of events.entries()) {
      const v = variables(p, sample(p, event), {}, "Discord", false, statuses);
      const live = render(standard, v);
      assert.deepEqual(render(standard, v, true).embeds, live.embeds);
      assert.equal(live.embeds[0].author?.name, p.name + " · Build " + event);
      assert.equal(live.embeds[0].author?.icon_url,
        "https://cdn.discordapp.com/emojis/1234567890123456" + index + ".webp?size=64");
      assert.equal(live.embeds[0].title, undefined);
      const branded = render({ ...standard, author: "Build bot" }, v);
      assert.equal(branded.embeds[0].author?.name, "Build bot");
      assert.equal(branded.embeds[0].thumbnail?.url, live.embeds[0].author?.icon_url);
    }
  }
});
