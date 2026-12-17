import assert from "node:assert/strict";
import test from "node:test";
import {
  D1_ROW_BYTE_LIMIT,
  MONTH_USERNAME_BYTE_BUDGET,
  estimateMonthlyUsernameCapacity,
  planMonthlyUsernameAppend,
} from "../runtime/manifest-capacity.mjs";

test("estimates include quotes, separators and the intentional row headroom", () => {
  assert.equal(estimateMonthlyUsernameCapacity(10), 138461);
  assert.equal(estimateMonthlyUsernameCapacity(15), 100000);
  assert.equal(estimateMonthlyUsernameCapacity(20), 78260);
  assert.equal(estimateMonthlyUsernameCapacity(24, D1_ROW_BYTE_LIMIT), 74074);
  assert.equal(estimateMonthlyUsernameCapacity(24), 66666);
  assert.throws(() => estimateMonthlyUsernameCapacity(0), RangeError);
});

test("appends exact canonical tokens while ignoring repeats in a replay", () => {
  const r = planMonthlyUsernameAppend("'alpha';'alphab'", ["alpha", "beta", "beta"]);
  assert.deepEqual(r, {status: "append", usernames: "'alpha';'alphab';'beta'", byteCount: 23, appendedCount: 1});
  assert.deepEqual(planMonthlyUsernameAppend(r.usernames, ["alpha", "beta"]), {status: "unchanged", byteCount: 23});
});

test("rejects malformed existing rows and noncanonical additions", () => {
  for (const invalid of ["'a';", "'a';'a'", "a", "'a\n'"]) {
    assert.deepEqual(planMonthlyUsernameAppend(invalid, ["good"]), {status: "invalid-existing"});
  }
  for (const invalid of ["@name", "NAME", "display name", "a;b", "a'b", "a\n"]) {
    assert.deepEqual(planMonthlyUsernameAppend("", [invalid]), {status: "invalid-addition"});
  }
});

test("never returns a partial write if a whole batch does not fit", () => {
  assert.equal(planMonthlyUsernameAppend("'abc'", ["d"], 9).status, "append");
  const r = planMonthlyUsernameAppend("'abc'", ["d", "e"], 9);
  assert.deepEqual(r, {status: "would-overflow", existingBytes: 5, projectedBytes: 13, byteBudget: 9, pendingCount: 2});
  assert.ok(!Object.hasOwn(r, "usernames"));
});

test("synthetic 24-byte bucket fits 66,666 entries and holds the next", () => {
  const total = estimateMonthlyUsernameCapacity(24);
  const fake = i => "fixture_" + i.toString(36).padStart(16, "0");
  const r = planMonthlyUsernameAppend("", Array.from({length: total}, (_, i) => fake(i)));
  assert.equal(r.status, "append");
  assert.equal(Buffer.byteLength(r.usernames), 1_799_981);
  const overflow = planMonthlyUsernameAppend(r.usernames, [fake(total)]);
  assert.equal(overflow.status, "would-overflow");
  assert.equal(overflow.projectedBytes, 1_800_008);
  assert.equal(overflow.byteBudget, MONTH_USERNAME_BYTE_BUDGET);
});
