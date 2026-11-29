import assert from "node:assert/strict";
import { test } from "node:test";
import { auc, confusion, fmtRate, mcnemar, wilson } from "../scripts/lib/metrics.mjs";
import { analyse } from "./routing/live-analysis.mjs";
import { offlineMetrics } from "./routing/metrics.mjs";

test("wilson, confusion, auc, mcnemar", () => {
  assert.deepEqual(wilson(0, 0), [0, 0]);
  const [lo, hi] = wilson(8, 10);
  assert.ok(lo > 0.4 && lo < 0.5 && hi > 0.94 && hi < 0.97);
  const m = confusion([{ actual: true, predicted: true }, { actual: true, predicted: false }, { actual: false, predicted: false }, { actual: false, predicted: true }, { actual: true, predicted: true }]);
  assert.deepEqual([m.tp, m.fn, m.tn, m.fp], [2, 1, 1, 1]);
  assert.equal(m.accuracy.value, 0.6);
  assert.equal(m.ppv.value, 2 / 3);
  assert.equal(m.npv.value, 0.5);
  assert.equal(confusion([]).ppv.value, null);
  assert.equal(auc([{ actual: true, score: 2 }, { actual: false, score: 1 }]), 1);
  assert.equal(auc([{ actual: true, score: 1 }, { actual: false, score: 1 }]), 0.5);
  assert.equal(auc([{ actual: true, score: 1 }]), null);
  assert.equal(mcnemar(0, 0), 1);
  assert.ok(mcnemar(10, 0) < 0.01);
  assert.ok(mcnemar(3, 2) > 0.9);
  assert.match(fmtRate(m.accuracy), /^60\.0% \[/);
  assert.match(fmtRate(confusion([]).ppv), /^n\/a/);
});

test("live analysis: per model and arm, paired comparison", () => {
  const rec = (arm, i, positive, correctFirst, first) => ({ model: "m", arm, i, prompt: `p${i}`, positive, correctFirst, first, cost: 0.1, tokens: 1000 });
  const rows = analyse([rec("off", 1, true, false, null), rec("off", 2, false, true, null), rec("lean", 1, true, true, "x"), rec("lean", 2, false, true, null)], (p) => (p === "p1" ? 1 : 0));
  const lean = rows.find((r) => r.arm === "lean");
  assert.equal(lean.accuracy.value, 1);
  assert.deepEqual({ better: lean.paired.better, worse: lean.paired.worse }, { better: 1, worse: 0 });
  assert.equal(rows.find((r) => r.arm === "off").fn, 1);
  assert.equal(lean.costPerCorrect, 0.1);
});

test("offline routing metrics meet the classifier gates", () => {
  const m = offlineMetrics();
  assert.ok(m.accuracy.value >= 0.88, `accuracy ${m.accuracy.value}`);
  assert.ok(m.ppv.value >= 0.9, `ppv ${m.ppv.value}`);
  assert.ok(m.auc >= 0.9, `auc ${m.auc}`);
});
