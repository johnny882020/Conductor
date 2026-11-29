// Analyses live A/B results (JSONL from the harness): per model and arm, the confusion matrix with
// accuracy, PPV, NPV, sensitivity, specificity (Wilson 95% CIs), McNemar vs the "off" arm, AUC of
// Conductor's confidence for predicting a correct outcome, and cost.
// Positive = a prompt an installed skill fits. Predicted positive = Claude called a skill or agent.
// A skill call counts as a true positive only when it is a right one (a wrong skill is a false positive).
// Run: node test/routing/live-analysis.mjs <results-*.jsonl ...>

import { readFileSync } from "node:fs";
import { createEngine } from "../../scripts/lib/engine.mjs";
import { auc, confusion, fmtRate, mcnemar } from "../../scripts/lib/metrics.mjs";

export function analyse(records, confidenceOf = () => 0) {
  const byKey = new Map();
  for (const r of records) {
    const k = `${r.model}|${r.arm}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
  }
  const out = [];
  for (const [k, rs] of byKey) {
    const [model, arm] = k.split("|");
    const items = rs.map((r) => ({ actual: r.positive, predicted: r.positive ? r.correctFirst : r.first !== null }));
    const m = confusion(items);
    const misroutes = rs.filter((r) => r.positive && r.first !== null && !r.correctFirst).length;
    const scored = rs.map((r) => ({ actual: r.correctFirst && r.positive, score: confidenceOf(r.prompt) }));
    const off = byKey.get(`${model}|off`);
    let paired;
    if (off && arm !== "off") {
      const offBy = new Map(off.map((r) => [r.i, r.correctFirst]));
      let b = 0;
      let c = 0;
      for (const r of rs) {
        if (!offBy.has(r.i)) continue;
        if (r.correctFirst && !offBy.get(r.i)) b++;
        if (!r.correctFirst && offBy.get(r.i)) c++;
      }
      paired = { better: b, worse: c, p: mcnemar(b, c) };
    }
    const cost = rs.reduce((s, r) => s + r.cost, 0);
    const correct = rs.filter((r) => r.correctFirst).length;
    out.push({ model, arm, n: rs.length, ...m, misroutes, auc: auc(scored.filter((s) => true)), paired, cost, costPerRun: cost / rs.length, costPerCorrect: correct ? cost / correct : null, tokensPerRun: rs.reduce((s, r) => s + (r.tokens ?? 0), 0) / rs.length });
  }
  return out.sort((a, b) => a.model.localeCompare(b.model) || ["off", "on", "lean"].indexOf(a.arm) - ["off", "on", "lean"].indexOf(b.arm));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const records = process.argv.slice(2).flatMap((f) => readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)));
  const engine = createEngine({ learn: false });
  const conf = new Map();
  const confidenceOf = (p) => {
    if (!conf.has(p)) {
      const r = engine.route(p);
      conf.set(p, r.skip ? 0 : r.conf.value + (r.conf.level === "high" ? 1 : r.conf.level === "medium" ? 0.5 : 0));
    }
    return conf.get(p);
  };
  for (const a of analyse(records, confidenceOf)) {
    console.log(`\n${a.model} · ${a.arm} · n=${a.n}   TP ${a.tp}  FP ${a.fp} (misroutes ${a.misroutes})  TN ${a.tn}  FN ${a.fn}`);
    for (const k of ["accuracy", "ppv", "npv", "sensitivity", "specificity"]) console.log(`  ${k.padEnd(12)} ${fmtRate(a[k])}`);
    console.log(`  AUC (Conductor confidence vs correct)  ${a.auc === null ? "n/a" : a.auc.toFixed(3)}`);
    if (a.paired) console.log(`  vs off: better on ${a.paired.better}, worse on ${a.paired.worse}, McNemar p=${a.paired.p.toFixed(3)}`);
    console.log(`  cost $${a.cost.toFixed(2)} · $${a.costPerRun.toFixed(3)}/run · $${a.costPerCorrect?.toFixed(3)}/correct · ${Math.round(a.tokensPerRun)} tokens/run`);
  }
}
