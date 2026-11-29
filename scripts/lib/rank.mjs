// Ranks components for a prompt: BM25F over weighted fields, trigger-phrase and synonym boosts,
// intent and learned boosts. Every weight lives in a params object so the tuner can improve it.
// Pure and deterministic.

import { FIELDS } from "./index.mjs";
import { normalizePhrase, stem, tokens, words } from "./text.mjs";

/**
 * Default ranking parameters: generation 1, found by `conductor tune` on the seed cases (accepted
 * by the ratchet: held-out top-1 63.6% -> 75.8%, top-3 90.9% -> 97.0%). Each install keeps tuning
 * from here on its own learned cases; see tune.mjs.
 */
export const DEFAULT_PARAMS = Object.freeze({
  fields: { name: 3, when: 4.6875, desc: 1.2, meta: 0.36 },
  k1: 1.5,
  b: 0.75,
  synWeight: 0.18,
  phraseBoost: 2.5,
  coverage: 0.15,
  intentBoost: 5,
  userOnlyPenalty: 0.85,
  kind: { skill: 1, command: 0.9, agent: 0.9, workflow: 0.9, tool: 0.85, mcp: 0.55 },
  learnedSynonyms: true,
});

/** Merges partial params over the defaults (one level deep for fields and kind). */
export function withDefaults(input) {
  const p = input ?? {};
  return {
    ...DEFAULT_PARAMS,
    ...p,
    fields: { ...DEFAULT_PARAMS.fields, ...(p.fields ?? {}) },
    kind: { ...DEFAULT_PARAMS.kind, ...(p.kind ?? {}) },
  };
}

/** Synonyms kept per stem, and words read per group: learned groups cannot blow up routing. */
export const MAX_SYNONYMS_PER_STEM = 50;
const MAX_GROUP_WORDS = 12;

/** Builds a stemmed synonym map from groups like [["deck","slides","pptx"], ...]. Linear in the groups' size. */
export function synonymMap(groups, into = new Map()) {
  const sets = new Map();
  for (const [k, v] of into) sets.set(k, new Set(v));
  for (const g of Array.isArray(groups) ? groups : []) {
    if (!Array.isArray(g)) continue;
    const stems = [...new Set(g.slice(0, MAX_GROUP_WORDS).flatMap((w) => tokens(String(w).slice(0, 64))))];
    for (const s of stems) {
      let set = sets.get(s);
      if (!set) sets.set(s, (set = new Set()));
      for (const x of stems) if (x !== s && set.size < MAX_SYNONYMS_PER_STEM) set.add(x);
    }
  }
  for (const [k, set] of sets) into.set(k, [...set]);
  return into;
}

/** Query terms with weights: the prompt's own terms (1.0) and their synonyms (synWeight). */
export function queryTerms(prompt, synonyms = new Map(), synWeight = DEFAULT_PARAMS.synWeight) {
  const q = new Map();
  for (const t of tokens(prompt)) q.set(t, 1);
  if (synWeight > 0) for (const t of [...q.keys()]) for (const s of synonyms.get(t) ?? []) if (!q.has(s)) q.set(s, synWeight);
  return q;
}

const prepared = new WeakMap();

/** Per-index precomputation: term counts per field and an inverted index, built once. */
export function prepare(index) {
  let p = prepared.get(index);
  if (p) return p;
  const postings = new Map();
  const phraseDocs = [];
  const docs = index.docs.map((doc, i) => {
    const counts = {};
    for (const k of Object.keys(FIELDS)) {
      const m = new Map();
      for (const t of doc.f[k]) {
        m.set(t, (m.get(t) ?? 0) + 1);
        let list = postings.get(t);
        if (!list) postings.set(t, (list = new Set()));
        list.add(i);
      }
      counts[k] = m;
    }
    if (doc.phrases.length) phraseDocs.push(i);
    return { doc, counts, lens: Object.fromEntries(Object.keys(FIELDS).map((k) => [k, doc.f[k].length])) };
  });
  p = { docs, postings, phraseDocs };
  prepared.set(index, p);
  return p;
}

function idf(index, t) {
  const n = index.n || 1;
  const df = index.df[t] ?? 0;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}

/**
 * Scores components for a prompt. Returns [{doc, score, matched, phraseHits}] sorted best first.
 * `prior(id)` adds learned boosts; `boostStems` favours components named for the task's intent.
 */
export function rank(index, prompt, { synonyms = new Map(), prior = () => 0, limit = 10, kinds, boostStems = [], params } = {}) {
  const P = params ?? DEFAULT_PARAMS;
  const q = queryTerms(prompt, synonyms, P.synWeight);
  if (q.size === 0) return [];
  const { docs, postings, phraseDocs } = prepare(index);
  const phraseText = normalizePhrase(prompt);
  // Only documents that contain a query term, or match a trigger phrase, can score.
  const candidates = new Set();
  for (const t of q.keys()) for (const i of postings.get(t) ?? []) candidates.add(i);
  for (const i of phraseDocs) if (docs[i].doc.phrases.some((ph) => phraseText.includes(ph))) candidates.add(i);
  const idfs = new Map([...q.keys()].map((t) => [t, idf(index, t)]));
  const fieldKeys = Object.keys(FIELDS);
  const results = [];
  for (const i of candidates) {
    const { doc, counts, lens } = docs[i];
    if (kinds && !kinds.includes(doc.kind)) continue;
    let score = 0;
    const matched = [];
    for (const [t, qw] of q) {
      let tf = 0;
      for (const k of fieldKeys) {
        const c = counts[k].get(t);
        if (!c) continue;
        tf += ((P.fields[k] ?? 1) * c) / (1 - P.b + (P.b * lens[k]) / (index.avg[k] || 1));
      }
      if (tf <= 0) continue;
      score += qw * idfs.get(t) * ((tf * (P.k1 + 1)) / (tf + P.k1));
      if (qw === 1) matched.push(t);
    }
    let phraseHits = 0;
    for (const ph of doc.phrases) if (phraseText.includes(ph)) phraseHits++;
    if (phraseHits) score += P.phraseBoost * Math.min(phraseHits, 3);
    if (score <= 0) continue;
    if (boostStems.length && doc.f.name.some((t) => boostStems.some((b) => t.startsWith(b)))) score += P.intentBoost;
    score *= 1 + P.coverage * Math.max(0, matched.length - 1);
    score += prior(doc.id);
    if (!doc.modelInvocable) score *= P.userOnlyPenalty;
    score *= P.kind[doc.kind] ?? 1;
    results.push({ doc, score, matched, phraseHits });
  }
  results.sort((a, b) => b.score - a.score || a.doc.id.localeCompare(b.doc.id));
  return results.slice(0, limit);
}

/** The best possible score scale for a prompt, used to turn scores into a 0..1 confidence. */
export function queryScale(index, prompt, synonyms, params = DEFAULT_PARAMS) {
  let s = 0;
  for (const [t, w] of queryTerms(prompt, synonyms, params.synWeight)) if (w === 1) s += idf(index, t) * (params.k1 + 1);
  return s || 1;
}

/** Minimum rarity (IDF) for a prompt word in a candidate's own name or triggers to count as strong evidence. */
export const NAME_HIT_IDF = 3;

/**
 * True when a rare prompt term (or its synonym) appears in the document's own name or trigger
 * phrases. Calibrated on the seed cases: it rescues correct matches that score low on short
 * prompts and promotes no wrong or out-of-domain ones (see docs/ab-test-2026-11-28.md).
 */
export function nameHit(index, prompt, doc, synonyms = new Map(), params = DEFAULT_PARAMS) {
  if (!doc) return false;
  const field = new Set([...doc.f.name, ...doc.f.when]);
  for (const t of queryTerms(prompt, synonyms, params.synWeight).keys()) if (field.has(t) && idf(index, t) >= NAME_HIT_IDF) return true;
  return false;
}

/**
 * high / medium / low from the top score, the score scale and the margin to the runner-up.
 * `hit` (see nameHit) lifts a low match to medium. `clear` marks one candidate as the clear winner,
 * which lets the routing note be short and firm.
 */
export function confidence(results, scale, { hit = false } = {}) {
  if (!results.length) return { level: "low", value: 0, clear: false };
  const top = results[0].score;
  const second = results[1]?.score ?? 0;
  const value = Math.min(1, top / scale);
  const margin = second ? top / second : 2;
  const phrase = results[0].phraseHits > 0;
  let level = (value >= 0.45 && margin >= 1.15) || (phrase && value >= 0.3) ? "high" : value >= 0.22 ? "medium" : "low";
  if (level === "low" && hit) level = "medium";
  const clear = (level === "high" && margin >= 1.25) || (hit && level !== "low" && margin >= 1.3 && value >= 0.3);
  return { level, value: Number(value.toFixed(3)), clear };
}

/** Distinct content words of the prompt (unstemmed), for SearchPlugins keyword suggestions. */
export function keywordsFor(prompt, max = 4) {
  const ws = words(prompt).filter((w) => w.length >= 4 && tokens(w).length);
  const seen = new Set();
  const out = [];
  for (const w of ws) {
    const s = stem(w);
    if (seen.has(s)) continue;
    seen.add(s);
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}
