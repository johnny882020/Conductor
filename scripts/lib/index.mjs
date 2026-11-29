// The routing index: tokenised fields per component plus corpus statistics for BM25F.
// Cached as JSON in the plugin's data folder; rebuilt when the component fingerprint changes.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { discover, fingerprint } from "./discover.mjs";
import { dataDir, ensurePrivateDir, writeJsonPrivate } from "./store.mjs";
import { normalizePhrase, tokens } from "./text.mjs";

export { dataDir };

export const INDEX_VERSION = 3;

/** Field weights for BM25F. */
export const FIELDS = { name: 3, when: 3, desc: 2, meta: 0.6 };

function nameText(e) {
  const local = (id) => id.replace(/^mcp__plugin_/, "").split(":").pop();
  return [local(e.id), ...e.aliases.map(local), e.frontName ?? ""].join(" ").replace(/[-_]/g, " ");
}

/** Tokenised fields of one component. */
const cap = (t) => String(t ?? "").slice(0, MAX_FIELD_CHARS);
export function fieldsOf(e) {
  return {
    name: tokens(cap(nameText(e))),
    when: tokens(cap([e.whenToUse, ...e.triggers].join(" . "))),
    desc: tokens(cap(e.description)),
    meta: tokens(cap([e.argHint, ...e.keywords, e.plugin, e.pluginDescription ?? ""].join(" "))),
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

/** Longest text per field that is tokenised: a hostile 256 KB description costs no more than 4 KB. */
export const MAX_FIELD_CHARS = 4096;
/** Index caches kept per data folder (one per project); older ones are removed. */
export const MAX_INDEX_FILES = 20;

/**
 * The index cache for one project. Project .claude components differ per project, so each project
 * (resolved cwd) gets its own file: one repository's components never reach another's sessions.
 */
export function indexFile(dir, cwd = process.cwd()) {
  const key = createHash("sha256").update(resolve(String(cwd))).digest("hex").slice(0, 16);
  return join(dir, `index-${key}.json`);
}

function pruneIndexFiles(dir) {
  try {
    const files = readdirSync(dir)
      .filter((f) => /^index-[0-9a-f]{16}\.json$/.test(f))
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files.slice(MAX_INDEX_FILES)) unlinkSync(join(dir, f));
  } catch {
    /* best effort */
  }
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
  ensurePrivateDir(dirname(file));
  writeJsonPrivate(file, idx);
  pruneIndexFiles(dirname(file));
}

/**
 * Loads the index. mode "fresh" re-discovers and rebuilds only when the fingerprint changed
 * (SessionStart); mode "fast" uses the cache when it exists and is younger than maxAgeMs (prompts).
 */
export function loadIndex({ roots, env = process.env, mode = "fast", maxAgeMs = 6 * 3600_000 } = {}) {
  const file = indexFile(dataDir(env), roots?.cwd ?? process.cwd());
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
    if (mode === "fresh") {
      try {
        writeCache(file, cached); // refresh the timestamp
      } catch {
        /* read-only or unsafe data dir: still usable in memory */
      }
    }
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

export const indexExists = (env = process.env, cwd = process.cwd()) => existsSync(indexFile(dataDir(env), cwd));
