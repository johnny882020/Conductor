// Learning from use: which components Claude actually starts, and for which prompt terms.
// Stored locally in the plugin data folder; nothing leaves the machine. Prompt text is never stored.
//   learned.json  per component: decaying use count + hashed term associations (the prior)
//   cases.jsonl   labelled cases for the tuner: stemmed terms + the component actually used
//   learned.json  synonyms: prompt stem -> component-name stem co-occurrence on misses
// Boosts decay with a 30-day half-life so old habits fade. Turn all of it off with learn=false.

import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tokens } from "./text.mjs";

export const HALF_LIFE_DAYS = 30;
const MAX_TERMS_PER_ID = 200;
const MAX_CASES = 500;
export const SYNONYM_PROMOTE_AT = 3;

export const hashTerm = (t) => createHash("sha256").update(`conductor:${t}`).digest("base64url").slice(0, 10);
export const hashedTerms = (prompt) => [...new Set(tokens(prompt))].slice(0, 40).map(hashTerm);

const decay = (ageMs) => Math.pow(0.5, ageMs / (HALF_LIFE_DAYS * 86400_000));

function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}
const PRIVATE = { mode: 0o600 };
const PRIVATE_DIR = { recursive: true, mode: 0o700 };

function writeJson(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(data), PRIVATE);
  renameSync(tmp, file);
}

/** Records what was suggested for a prompt, so a later tool use can be matched to it. */
export function rememberSuggestion(dir, sessionId, { ids, prompt, at = Date.now() }) {
  mkdirSync(join(dir, "sessions"), PRIVATE_DIR);
  const safe = String(sessionId || "default").replace(/[^\w.-]/g, "_").slice(0, 80);
  writeJson(join(dir, "sessions", `${safe}.json`), { ids, terms: hashedTerms(prompt), stems: [...new Set(tokens(prompt))].slice(0, 40), at, used: [] });
}

function lastSuggestion(dir, sessionId) {
  const safe = String(sessionId || "default").replace(/[^\w.-]/g, "_").slice(0, 80);
  return readJson(join(dir, "sessions", `${safe}.json`), undefined);
}

/**
 * Records that Claude started a component. `nameStems` are the component's own name stems (from the
 * index), used to learn synonyms when the prompt said it differently. Returns the log record.
 */
export function recordUse(dir, { sessionId, id, tool, at = Date.now(), nameStems = [] }) {
  mkdirSync(dir, PRIVATE_DIR);
  const last = lastSuggestion(dir, sessionId);
  const fresh = last && at - last.at < 30 * 60_000 ? last : undefined;
  const rankIdx = fresh ? fresh.ids.indexOf(id) : -1;
  const record = { at, tool, id, suggested: rankIdx >= 0, rank: rankIdx >= 0 ? rankIdx + 1 : null };
  appendFileSync(join(dir, "usage.jsonl"), `${JSON.stringify(record)}\n`, PRIVATE);

  // Loop 2, miss capture: every first use after a routed prompt becomes a labelled case.
  if (fresh?.stems?.length && !(fresh.used ?? []).includes(id)) {
    appendCase(dir, { at, stems: fresh.stems, expect: [id], hit: record.rank === 1, rank: record.rank });
    const safe = String(sessionId || "default").replace(/[^\w.-]/g, "_").slice(0, 80);
    try {
      writeJson(join(dir, "sessions", `${safe}.json`), { ...fresh, used: [...(fresh.used ?? []), id] });
    } catch {
      /* best effort */
    }
  }

  const file = join(dir, "learned.json");
  const learned = readJson(file, { ids: {}, synonyms: {} });
  learned.synonyms ??= {};
  // Loop 4, learned synonyms: on a miss, pair prompt stems with the component's name stems.
  if (fresh?.stems?.length && (record.rank === null || record.rank > 3) && nameStems.length) {
    const names = new Set(nameStems);
    for (const s of fresh.stems) {
      if (names.has(s)) continue;
      for (const n of names) {
        const key = `${s}|${n}`;
        learned.synonyms[key] = (learned.synonyms[key] ?? 0) + 1;
      }
    }
  }
  const cur = learned.ids[id] ?? { n: 0, at, terms: {} };
  const k = decay(at - cur.at);
  cur.n = cur.n * k + 1;
  cur.at = at;
  for (const t of Object.keys(cur.terms)) cur.terms[t] *= k;
  for (const t of fresh?.terms ?? []) cur.terms[t] = (cur.terms[t] ?? 0) + 1;
  const top = Object.entries(cur.terms).sort((a, b) => b[1] - a[1]).slice(0, MAX_TERMS_PER_ID);
  cur.terms = Object.fromEntries(top.filter(([, v]) => v > 0.05));
  learned.ids[id] = cur;
  writeJson(file, learned);
  return record;
}

/** A prior(id) function for rank(): small boosts for components used before, more for the same terms. */
export function priorFor(dir, prompt, now = Date.now()) {
  const learned = readJson(join(dir, "learned.json"), { ids: {} });
  const terms = new Set(hashedTerms(prompt));
  return (id) => {
    const e = learned.ids[id];
    if (!e) return 0;
    const k = decay(now - e.at);
    let termHits = 0;
    for (const [t, v] of Object.entries(e.terms)) if (terms.has(t)) termHits += v * k;
    return Math.min(1.5, 0.4 * Math.log1p(e.n * k)) + Math.min(4, 1.2 * Math.log1p(termHits));
  };
}

/** Summary for `conductor stats`. */
export function usageStats(dir) {
  let lines = [];
  try {
    lines = readFileSync(join(dir, "usage.jsonl"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  } catch {
    lines = [];
  }
  const total = lines.length;
  const suggested = lines.filter((l) => l.suggested).length;
  const top1 = lines.filter((l) => l.rank === 1).length;
  const byId = {};
  for (const l of lines) byId[l.id] = (byId[l.id] ?? 0) + 1;
  const most = Object.entries(byId).sort((a, b) => b[1] - a[1]).slice(0, 10);
  return { total, suggested, top1, hitRate: total ? suggested / total : 0, most };
}

/** The component a tool call started, e.g. Skill {skill} or Agent {subagent_type}. */
export function componentOf(toolName, toolInput = {}) {
  if (toolName === "Skill") return toolInput.skill ?? toolInput.name;
  if (toolName === "Agent" || toolName === "Task") return toolInput.subagent_type ?? "general-purpose";
  if (toolName === "Workflow") return toolInput.name ? `workflow:${toolInput.name}` : "Workflow";
  return undefined;
}

function appendCase(dir, c) {
  const file = join(dir, "cases.jsonl");
  appendFileSync(file, `${JSON.stringify(c)}\n`, PRIVATE);
  // Keep the newest MAX_CASES.
  try {
    const lines = readFileSync(file, "utf8").trim().split("\n");
    if (lines.length > MAX_CASES * 1.2) writeFileSync(file, `${lines.slice(-MAX_CASES).join("\n")}\n`, PRIVATE);
  } catch {
    /* best effort */
  }
}

/** Learned synonym groups: pairs seen at least SYNONYM_PROMOTE_AT times, as [[a, b], ...]. */
export function learnedSynonymGroups(dir, min = SYNONYM_PROMOTE_AT) {
  const learned = readJson(join(dir, "learned.json"), { synonyms: {} });
  return Object.entries(learned.synonyms ?? {})
    .filter(([, n]) => n >= min)
    .map(([k]) => k.split("|"));
}

/** Local synonym groups the user approved (from /conductor:improve). */
export function localSynonymGroups(dir) {
  const v = readJson(join(dir, "synonyms.local.json"), []);
  return Array.isArray(v) ? v.filter(Array.isArray) : [];
}

/** Adds an approved synonym group to synonyms.local.json. */
export function addLocalSynonyms(dir, group) {
  mkdirSync(dir, PRIVATE_DIR);
  const groups = localSynonymGroups(dir);
  groups.push(group.map(String));
  writeJson(join(dir, "synonyms.local.json"), groups);
  return groups.length;
}

/** Number of learned cases recorded since a given time. */
export function casesSince(dir, sinceMs) {
  try {
    return readFileSync(join(dir, "cases.jsonl"), "utf8")
      .trim()
      .split("\n")
      .filter(Boolean)
      .filter((l) => {
        try {
          return JSON.parse(l).at > sinceMs;
        } catch {
          return false;
        }
      }).length;
  } catch {
    return 0;
  }
}
