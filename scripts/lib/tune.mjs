// Self-tuning with a ratchet. Searches ranking parameters (coordinate descent over bounded
// multipliers) and accepts a new set only if:
//   1. the combined objective on the training cases (3/4 of seed + learned) improves,
//   2. the held-out quarter of the seed cases, never used for the search, does not regress, and
//   3. no seed case gets worse on top-1 or top-3 overall, and every skip/low check still holds.
// Accepted sets are versioned in params.json with history, so any change can be rolled back.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { evaluate, objective, readCases } from "./evaluate.mjs";
import { DEFAULT_PARAMS, withDefaults } from "./rank.mjs";

const KNOBS = [
  ["fields.name", 0.5, 8],
  ["fields.when", 0.5, 8],
  ["fields.desc", 0.5, 6],
  ["fields.meta", 0, 3],
  ["k1", 0.4, 3],
  ["b", 0.2, 1],
  ["synWeight", 0, 1],
  ["phraseBoost", 0, 8],
  ["coverage", 0, 0.5],
  ["intentBoost", 0, 12],
  ["kind.agent", 0.4, 1.2],
  ["kind.command", 0.4, 1.2],
  ["kind.mcp", 0.2, 1],
  ["kind.tool", 0.4, 1.2],
];
const STEPS = [0.6, 0.8, 1.25, 1.6];

const get = (p, path) => path.split(".").reduce((o, k) => o?.[k], p);
function set(p, path, v) {
  const copy = structuredClone(p);
  const keys = path.split(".");
  let o = copy;
  for (const k of keys.slice(0, -1)) o = o[k];
  o[keys.at(-1)] = v;
  return copy;
}

export const paramsFile = (dir) => join(dir, "params.json");

/** The current tuned params (or the defaults), plus their history. */
export function loadParams(dir) {
  try {
    const s = JSON.parse(readFileSync(paramsFile(dir), "utf8"));
    return { params: withDefaults(s.current), state: s };
  } catch {
    return { params: withDefaults(DEFAULT_PARAMS), state: { current: null, history: [] } };
  }
}

function saveState(dir, state) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmp = `${paramsFile(dir)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 1), { mode: 0o600 });
  renameSync(tmp, paramsFile(dir));
}

/** Deterministic split: every 4th labelled case is held out from the search. */
export function splitCases(cases) {
  const train = [];
  const holdout = [];
  cases.forEach((c, i) => ((c.expect && i % 4 === 3 ? holdout : train).push(c)));
  return { train, holdout };
}

function score(index, seed, learned, params, synonyms) {
  const { train, holdout } = splitCases(seed);
  const t = evaluate(index, train, { params, synonyms });
  const h = evaluate(index, holdout, { params, synonyms });
  const s = evaluate(index, seed, { params, synonyms });
  const l = learned.length ? evaluate(index, learned, { params, synonyms }) : undefined;
  const total = objective(t) + (l && l.cases ? (objective(l) * Math.min(l.cases, 200)) / 200 : 0);
  return { seed: s, train: t, holdout: h, learned: l, total };
}

const noRegression = (cand, base) =>
  cand.holdout.recall1 >= base.holdout.recall1 - 1e-9 &&
  cand.holdout.recall3 >= base.holdout.recall3 - 1e-9 &&
  cand.holdout.mrr >= base.holdout.mrr - 1e-9 &&
  cand.seed.recall1 >= base.seed.recall1 - 1e-9 &&
  cand.seed.recall3 >= base.seed.recall3 - 1e-9 &&
  cand.seed.skipOk === cand.seed.skipCases &&
  cand.seed.lowOk === cand.seed.lowCases;

/**
 * Tunes params. Options: index, seedCases, learnedCases, synonyms (a function params -> synonym map,
 * so learned synonyms can be switched on and off), rounds, timeBudgetMs.
 * Returns {accepted, before, after, params, evaluations}.
 */
export function tune({ index, seedCases, learnedCases = [], start = withDefaults(), synonymsFor, rounds = 3, timeBudgetMs = 20_000, now = Date.now }) {
  const t0 = now();
  const syn = (p) => (synonymsFor ? synonymsFor(p) : undefined);
  let best = start;
  let bestScore = score(index, seedCases, learnedCases, best, syn(best));
  const before = bestScore;
  let evaluations = 1;
  for (let r = 0; r < rounds; r++) {
    let improved = false;
    const knobs = [...KNOBS.map(([path, lo, hi]) => ({ path, lo, hi })), { path: "learnedSynonyms", bool: true }];
    for (const k of knobs) {
      if (now() - t0 > timeBudgetMs) break;
      const cur = get(best, k.path);
      const values = k.bool ? [!cur] : STEPS.map((m) => Math.min(k.hi, Math.max(k.lo, Number((cur === 0 ? m - 0.5 : cur * m).toFixed(4))))).filter((v) => v !== cur);
      for (const v of values) {
        const cand = set(best, k.path, v);
        const s = score(index, seedCases, learnedCases, cand, syn(cand));
        evaluations++;
        if (s.total > bestScore.total + 1e-3 && noRegression(s, before)) {
          best = cand;
          bestScore = s;
          improved = true;
        }
      }
    }
    if (!improved || now() - t0 > timeBudgetMs) break;
  }
  const accepted = bestScore.total > before.total + 1e-3;
  return { accepted, before, after: bestScore, params: best, evaluations, ms: now() - t0 };
}

/** Runs tune() and, when it improved, saves the new params with history. */
export function tuneAndSave(dir, opts) {
  const { params, state } = loadParams(dir);
  const res = tune({ ...opts, start: params });
  const summary = (s) => ({ top1: round(s.seed.recall1), top3: round(s.seed.recall3), mrr: round(s.seed.mrr), holdoutTop1: round(s.holdout.recall1), holdoutTop3: round(s.holdout.recall3), learnedCases: s.learned?.cases ?? 0, learnedTop3: s.learned ? round(s.learned.recall3) : null });
  const record = { at: new Date().toISOString(), learnedCases: opts.learnedCases?.length ?? 0, before: summary(res.before), after: summary(res.after), accepted: res.accepted };
  const next = { current: res.accepted ? res.params : state.current, history: [...(state.history ?? []), { ...record, params: res.accepted ? state.current : undefined }].slice(-20), lastTune: record };
  saveState(dir, next);
  return { ...res, record };
}

/** Goes back to the parameters in use before the last accepted tune. */
export function rollback(dir) {
  const { state } = loadParams(dir);
  const hist = [...(state.history ?? [])];
  while (hist.length) {
    const h = hist.pop();
    if (h.accepted) {
      saveState(dir, { ...state, current: h.params ?? null, history: hist, lastTune: { at: new Date().toISOString(), rolledBack: true } });
      return { rolledBack: true, to: h.params ? "previous tuned params" : "defaults" };
    }
  }
  return { rolledBack: false };
}

const round = (x) => Number(x.toFixed(4));
export const learnedCasesFile = (dir) => join(dir, "cases.jsonl");
export const readLearnedCases = (dir) => readCases(learnedCasesFile(dir));
