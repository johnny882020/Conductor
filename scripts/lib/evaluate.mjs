// Grades routing against labelled cases. Used by the benchmark test, by `conductor tune` and by
// the background tuner. Deterministic and free (no model calls).

import { readFileSync } from "node:fs";
import { route } from "./route.mjs";

/** Reads a JSONL file of cases; missing or broken lines are ignored. */
export function readCases(file) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip */
    }
  }
  return out;
}

/** Ids routed for a prompt, in order (parts of a multi-part prompt are interleaved by rank). */
export function routedIds(r) {
  if (r.skip) return [];
  if (r.parts?.length) {
    const ids = [];
    const max = Math.max(...r.parts.map((p) => p.results.length));
    for (let i = 0; i < max; i++) for (const p of r.parts) if (p.results[i]) ids.push(p.results[i].doc.id);
    return ids;
  }
  return r.results.map((x) => x.doc.id);
}

/**
 * Scores cases. A case is {prompt, expect:[ids]} (hit if any expected id is routed), or
 * {prompt, skip:true}, or {prompt, low:true}. Learned cases carry {stems:[...]} instead of a prompt.
 */
export function evaluate(index, cases, { params, synonyms, prior } = {}) {
  const known = new Set(index.docs.flatMap((d) => [d.id, ...d.aliases]));
  const m = { cases: 0, top1: 0, top3: 0, top5: 0, rr: 0, skipOk: 0, skipCases: 0, lowOk: 0, lowCases: 0, unlabeled: 0, misses: [] };
  for (const c of cases) {
    const prompt = c.prompt ?? (c.stems ?? []).join(" ");
    const r = route(prompt, { index, maxCandidates: 5, params, synonyms, prior, minWords: c.stems ? 1 : 4 });
    if (c.skip) {
      m.skipCases++;
      if (r.skip) m.skipOk++;
      else m.misses.push({ prompt, why: "should skip" });
      continue;
    }
    if (c.low) {
      m.lowCases++;
      if (r.skip || r.conf.level === "low") m.lowOk++;
      else m.misses.push({ prompt, why: `should be low, was ${r.conf.level}`, got: routedIds(r).slice(0, 3) });
      continue;
    }
    const expect = (c.expect ?? []).filter((id) => known.has(id));
    if (!expect.length) {
      m.unlabeled++;
      continue;
    }
    m.cases++;
    const ids = routedIds(r);
    const pos = ids.findIndex((id) => expect.includes(id));
    if (pos === 0) m.top1++;
    if (pos >= 0 && pos < 3) m.top3++;
    if (pos >= 0 && pos < 5) m.top5++;
    if (pos >= 0) m.rr += 1 / (pos + 1);
    if (pos < 0 || pos >= 3) m.misses.push({ prompt, why: pos < 0 ? (r.skip ? `skipped (${r.skip})` : "not in list") : `rank ${pos + 1}`, want: expect.slice(0, 3), got: ids.slice(0, 3) });
  }
  const n = m.cases || 1;
  return { ...m, recall1: m.top1 / n, recall3: m.top3 / n, recall5: m.top5 / n, mrr: m.rr / n };
}

/** One number to maximise: ranking quality, with skip and low-confidence cases as hard checks. */
export function objective(metrics) {
  const guard = (metrics.skipOk - metrics.skipCases) + (metrics.lowOk - metrics.lowCases); // <= 0
  return metrics.mrr + 0.5 * metrics.recall3 + 0.25 * metrics.recall1 + guard;
}
