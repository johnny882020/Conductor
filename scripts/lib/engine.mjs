// Assembles the routing engine: index + tuned params + synonyms (built-in, user-approved and,
// when the tuner allows it, learned) + learned prior. Hooks, CLI and the GUI all use this.

import { spawn } from "node:child_process";
import { join } from "node:path";
import { defaultRoots } from "./discover.mjs";
import { dataDir, loadIndex } from "./index.mjs";
import { synonymMap } from "./rank.mjs";
import { loadSynonyms, PLUGIN_ROOT, route } from "./route.mjs";
import { loadParams, readLearnedCases } from "./tune.mjs";
import { casesSince, learnedSynonymGroups, localSynonymGroups, priorFor } from "./usage.mjs";
import { readCases } from "./evaluate.mjs";

export const SEED_CASES = join(PLUGIN_ROOT, "data", "seed-cases.jsonl");
export const BUILTINS = join(PLUGIN_ROOT, "data", "builtins.json");
export const AUTO_TUNE_AFTER = 20;

/** Synonym map for a params set: base + approved local groups + learned groups (if enabled). */
export function synonymsFor(dir, params) {
  const base = new Map([...loadSynonyms()].map(([k, v]) => [k, [...v]]));
  synonymMap(localSynonymGroups(dir), base);
  if (params?.learnedSynonyms) synonymMap(learnedSynonymGroups(dir), base);
  return base;
}

export function createEngine({ env = process.env, cwd, mode = "fast", learn = true } = {}) {
  const roots = { ...defaultRoots(env), ...(cwd ? { cwd } : {}), builtinsFile: BUILTINS };
  const loaded = loadIndex({ roots, env, mode });
  const dir = dataDir(env);
  const { params, state } = loadParams(dir);
  const synonyms = synonymsFor(dir, params);
  return {
    index: loaded.index,
    rebuilt: loaded.rebuilt,
    counts: loaded.counts ?? loaded.index.counts,
    dir,
    params,
    paramsState: state,
    synonyms,
    route(prompt, opts = {}) {
      const prior = learn ? priorFor(dir, prompt) : undefined;
      return route(prompt, { index: loaded.index, params, synonyms, prior, ...opts });
    },
    seedCases: () => readCases(SEED_CASES),
    learnedCases: () => readLearnedCases(dir),
  };
}

/** True when enough new cases arrived since the last tune to make another one worthwhile. */
export function tuneDue(engine) {
  const last = engine.paramsState?.lastTune?.at ? Date.parse(engine.paramsState.lastTune.at) : 0;
  return casesSince(engine.dir, last) >= AUTO_TUNE_AFTER;
}

/** Starts `conductor tune` detached, so a session never waits for it. */
export function tuneInBackground(env = process.env) {
  try {
    const child = spawn(process.execPath, [join(PLUGIN_ROOT, "scripts", "cli.mjs"), "tune", "--quiet"], { detached: true, stdio: "ignore", env });
    child.unref();
    return true;
  } catch {
    return false;
  }
}
