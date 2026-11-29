// Offline routing quality as a classifier: does Conductor claim a fit (confidence medium or high),
// and is a right component among the ones it shows? Accuracy, PPV, NPV, sensitivity, specificity,
// ROC AUC of its confidence. Deterministic and free. Run: node test/routing/metrics.mjs
import { join } from "node:path";
import { readCases, routedIds } from "../../scripts/lib/evaluate.mjs";
import { auc, confusion, fmtRate } from "../../scripts/lib/metrics.mjs";
import { route } from "../../scripts/lib/route.mjs";
import { loadCatalogIndex, SEED } from "./bench.mjs";

export function offlineMetrics(index = loadCatalogIndex(), cases = [...readCases(SEED), ...readCases(join(SEED, "..", "..", "test", "routing", "negatives.jsonl"))]) {
  const items = [];
  const scored = [];
  for (const c of cases) {
    if (c.skip) continue;
    const r = route(c.prompt, { index });
    const positive = Boolean(c.expect?.length);
    const shown = r.skip ? [] : routedIds(r).slice(0, 3);
    const fitClaimed = !r.skip && r.conf.level !== "low";
    const right = positive && shown.some((id) => c.expect.includes(id));
    // A claimed fit only counts as a true positive when a right component is actually shown.
    items.push({ actual: positive, predicted: fitClaimed && (right || !positive), misroute: fitClaimed && positive && !right });
    scored.push({ actual: right, score: r.skip ? 0 : r.conf.value + (r.conf.level === "high" ? 1 : r.conf.level === "medium" ? 0.5 : 0) });
  }
  const m = confusion(items);
  return { ...m, misroutes: items.filter((i) => i.misroute).length, auc: auc(scored), n: items.length };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const m = offlineMetrics();
  console.log(`n=${m.n}  TP ${m.tp}  FP ${m.fp}  TN ${m.tn}  FN ${m.fn}  (misroutes among claimed fits: ${m.misroutes})`);
  for (const k of ["accuracy", "ppv", "npv", "sensitivity", "specificity"]) console.log(`${k.padEnd(12)} ${fmtRate(m[k])}`);
  console.log(`AUC (confidence vs right component shown): ${m.auc.toFixed(3)}`);
}
