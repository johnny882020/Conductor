// Assembles the routing engine: index + tuned params + synonyms (built-in, user-approved and,
// when the tuner allows it, learned) + learned prior. Hooks, CLI and the GUI all use this.

import { spawn } from "node:child_process";
import { join } from "node:path";
import { readConfig } from "./config.mjs";
import { defaultRoots } from "./discover.mjs";
import { loadIndex } from "./index.mjs";
import { dataDir, ensurePrivateDir, UnsafeDataDir } from "./store.mjs";
import { synonymMap } from "./rank.mjs";
import { loadSynonyms, PLUGIN_ROOT, route } from "./route.mjs";
import { loadParams, readLearnedCases } from "./tune.mjs";
import { casesSince, learnedSynonymGroups, localSynonymGroups, priorFor } from "./usage.mjs";
import { readCases } from "./evaluate.mjs";

export const SEED_CASES = join(PLUGIN_ROOT, "data", "seed-cases.jsonl");
export const BUILTINS = join(PLUGIN_ROOT, "data", "builtins.json");
export const AUTO_TUNE_AFTER = 20;

/** Synonym map for a params set: base + approved local groups + learned groups (if enabled and learning is on). */
export function synonymsFor(dir, params, { learn = true } = {}) {
  const base = new Map([...loadSynonyms()].map(([k, v]) => [k, [...v]]));
  synonymMap(localSynonymGroups(dir), base);
  if (learn && params?.learnedSynonyms) synonymMap(learnedSynonymGroups(dir), base);
  return base;
}

/**
 * `learn` turns the usage prior on for routing and learned synonyms on; both default to the user's
 * `learn` option (CLAUDE_PLUGIN_OPTION_LEARN), so switching learning off stops every learned effect
 * in hooks, CLI and dashboard alike.
 */
export function createEngine({ env = process.env, cwd, mode = "fast", learn = readConfig(env).learn, learnedSynonyms = readConfig(env).learn } = {}) {
  const roots = { ...defaultRoots(env), ...(cwd ? { cwd } : {}), builtinsFile: BUILTINS };
  const dir = dataDir(env);
  // Refuse a data folder that another user owns or that is a planted symlink: what it holds would
  // steer routing, and writes there could be redirected. Other errors (read-only disk) are tolerated.
  try {
    ensurePrivateDir(dir);
  } catch (e) {
    if (e instanceof UnsafeDataDir) throw e;
  }
  const loaded = loadIndex({ roots, env, mode });
  const { params, state } = loadParams(dir);
  const synonyms = synonymsFor(dir, params, { learn: learnedSynonyms });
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
