// The routing index: tokenised fields per component plus corpus statistics for BM25F.
// Cached as JSON in the plugin's data folder; rebuilt when the component fingerprint changes.

import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { discover, fingerprint } from "./discover.mjs";
import { normalizePhrase, tokens } from "./text.mjs";

export const INDEX_VERSION = 3;

/** Field weights for BM25F. */
export const FIELDS = { name: 3, when: 3, desc: 2, meta: 0.6 };

function nameText(e) {
  const local = (id) => id.replace(/^mcp__plugin_/, "").split(":").pop();
  return [local(e.id), ...e.aliases.map(local), e.frontName ?? ""].join(" ").replace(/[-_]/g, " ");
}

/** Tokenised fields of one component. */
export function fieldsOf(e) {
  return {
    name: tokens(nameText(e)),
    when: tokens([e.whenToUse, ...e.triggers].join(" . ")),
    desc: tokens(e.description),
    meta: tokens([e.argHint, ...e.keywords, e.plugin, e.pluginDescription ?? ""].join(" ")),
  };
}

/** Builds the index from discovered entries. */
export function buildIndex(entries, fp = "") {
  const docs = entries.map((e) => {
    const f = fieldsOf(e);
    return {
      id: e.id,
      kind: e.kind,
      plugin: e.plugin,
      aliases: e.aliases,
      description: e.description,
      modelInvocable: e.modelInvocable,
      userInvocable: e.userInvocable,
      phrases: e.triggers.map(normalizePhrase).filter((p) => p.trim().split(" ").length >= 2),
      f,
    };
  });
  const df = {};
  const total = { name: 0, when: 0, desc: 0, meta: 0 };
  for (const d of docs) {
    const seen = new Set();
    for (const k of Object.keys(FIELDS)) {
      total[k] += d.f[k].length;
      for (const t of d.f[k]) seen.add(t);
    }
    for (const t of seen) df[t] = (df[t] ?? 0) + 1;
  }
  const n = Math.max(docs.length, 1);
  const avg = Object.fromEntries(Object.keys(FIELDS).map((k) => [k, total[k] / n || 1]));
  return { version: INDEX_VERSION, fingerprint: fp, builtAt: new Date().toISOString(), n: docs.length, df, avg, docs };
}

/** Index file location: ${CLAUDE_PLUGIN_DATA}/index.json, or a temp folder when run outside Claude Code. */
export function dataDir(env = process.env) {
  return env.CLAUDE_PLUGIN_DATA || env.CONDUCTOR_DATA || join(env.TMPDIR || "/tmp", "conductor-data");
}

function readCache(file) {
  try {
    const idx = JSON.parse(readFileSync(file, "utf8"));
    return idx.version === INDEX_VERSION ? idx : undefined;
  } catch {
    return undefined;
  }
}

function writeCache(file, idx) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(idx), { mode: 0o600 });
  renameSync(tmp, file);
}

/**
 * Loads the index. mode "fresh" re-discovers and rebuilds only when the fingerprint changed
 * (SessionStart); mode "fast" uses the cache when it exists and is younger than maxAgeMs (prompts).
 */
export function loadIndex({ roots, env = process.env, mode = "fast", maxAgeMs = 6 * 3600_000 } = {}) {
  const file = join(dataDir(env), "index.json");
  const cached = readCache(file);
  if (mode === "fast" && cached) {
    let age = Infinity;
    try {
      age = Date.now() - statSync(file).mtimeMs;
    } catch {
      /* missing */
    }
    if (age < maxAgeMs) return { index: cached, rebuilt: false, file };
  }
  const found = discover(roots);
  const fp = fingerprint(found.entries);
  if (cached && cached.fingerprint === fp) {
    if (mode === "fresh") writeCache(file, cached); // refresh the timestamp
    return { index: cached, rebuilt: false, file, counts: found.counts };
  }
  const index = buildIndex(found.entries, fp);
  index.counts = found.counts;
  try {
    writeCache(file, index);
  } catch {
    /* read-only data dir: still usable in memory */
  }
  return { index, rebuilt: true, file, counts: found.counts };
}

export const indexExists = (env = process.env) => existsSync(join(dataDir(env), "index.json"));
