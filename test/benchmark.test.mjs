import assert from "node:assert/strict";
import { test } from "node:test";
import { runBenchmark } from "./routing/bench.mjs";

// Gates from the plan: top-3 >= 85%, top-1 >= 60%, every skip and low-confidence case right.
test("routing benchmark meets the gates on the 680-component catalog", () => {
  const r = runBenchmark();
  assert.ok(r.cases >= 120, `only ${r.cases} cases`);
  assert.ok(r.recall3 >= 0.85, `top-3 ${r.recall3}`);
  assert.ok(r.recall1 >= 0.6, `top-1 ${r.recall1}`);
  assert.equal(r.skipOk, r.skipCases);
  assert.equal(r.lowOk, r.lowCases);
  console.log(`# benchmark: top-1 ${(r.recall1 * 100).toFixed(1)}%, top-3 ${(r.recall3 * 100).toFixed(1)}%, top-5 ${(r.recall5 * 100).toFixed(1)}%, MRR ${r.mrr.toFixed(3)}`);
});
