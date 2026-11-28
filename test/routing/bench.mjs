// Offline routing benchmark: the seed cases against a fixed catalog. Deterministic and free.
// Run: node test/routing/bench.mjs [--verbose]

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate, readCases } from "../../scripts/lib/evaluate.mjs";
import { buildIndex } from "../../scripts/lib/index.mjs";

const here = dirname(fileURLToPath(import.meta.url));
export const SEED = join(here, "..", "..", "data", "seed-cases.jsonl");

export function loadCatalogIndex(file = join(here, "..", "fixtures", "catalog.json")) {
  const entries = JSON.parse(readFileSync(file, "utf8")).map((e) => ({ aliases: [], triggers: [], keywords: [], ...e }));
  return buildIndex(entries, "fixture");
}

export const runBenchmark = (index = loadCatalogIndex(), cases = readCases(SEED), opts = {}) => evaluate(index, cases, opts);

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = runBenchmark();
  console.log(`cases ${r.cases} (+${r.unlabeled} unlabeled) | top-1 ${(r.recall1 * 100).toFixed(1)}% | top-3 ${(r.recall3 * 100).toFixed(1)}% | top-5 ${(r.recall5 * 100).toFixed(1)}% | MRR ${r.mrr.toFixed(3)} | skip ${r.skipOk}/${r.skipCases} | low ${r.lowOk}/${r.lowCases}`);
  if (process.argv.includes("--verbose")) for (const x of r.misses) console.log(" -", JSON.stringify(x));
}
