// One routing pass: prompt -> skip, or a ranked shortlist with a task shape and a routing note.
// Shared by the UserPromptSubmit hook and the `conductor route` command.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatBrief } from "./brief.mjs";
import { confidence, DEFAULT_PARAMS, keywordsFor, nameHit, queryScale, rank, synonymMap } from "./rank.mjs";
import { INTENT_BOOST, taskShape } from "./shape.mjs";
import { stem, words } from "./text.mjs";

export const PLUGIN_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

let synonymsCache;
export function loadSynonyms(file = join(PLUGIN_ROOT, "data", "synonyms.json")) {
  if (!synonymsCache) {
    try {
      synonymsCache = synonymMap(JSON.parse(readFileSync(file, "utf8")));
    } catch {
      synonymsCache = new Map();
    }
  }
  return synonymsCache;
}

const CONDUCT = /^\/(?:conductor:)?conduct\b\s*/i;

/** Splits a slash command off the prompt. Returns {command, rest} or undefined. */
export function slashCommand(prompt) {
  const m = /^\/([\w:.-]+)(?:\s+([\s\S]*))?$/.exec(String(prompt ?? "").trim());
  return m ? { command: m[1], rest: m[2] ?? "" } : undefined;
}

/**
 * Routes a prompt. Options: index (required), maxCandidates, minWords, prior.
 * Returns {skip: reason} or {results, shape, conf, brief, deep, text}.
 */
export const MAX_PROMPT_CHARS = 8000;

export function route(prompt, { index, maxCandidates = 5, minWords = 4, prior, synonyms = loadSynonyms(), params = DEFAULT_PARAMS }) {
  let text = (typeof prompt === "string" ? prompt : "").slice(0, MAX_PROMPT_CHARS).trim();
  let deep = false;
  if (CONDUCT.test(text)) {
    deep = true;
    text = text.replace(CONDUCT, "").replace(/^ultra\b\s*/i, "");
  } else if (slashCommand(text)) {
    return { skip: "slash-command" };
  }
  if (!text) return { skip: "empty" };
  const shape = taskShape(text, { minWords: deep ? 1 : minWords });
  if (shape.kind === "trivial") return { skip: "trivial" };
  const boostStems = shape.intents.flatMap((i) => INTENT_BOOST[i] ?? []);
  const show = displayWords(text);
  const keywords = keywordsFor(text);
  const total = index.n;

  // A multi-part task: route each part on its own.
  if (shape.segments.length >= 2) {
    const perPart = deep ? 4 : Math.max(2, Math.min(3, Math.floor(8 / shape.segments.length)));
    const parts = shape.segments.slice(0, 6).map((seg) => {
      const segShape = taskShape(seg, { minWords: 1 });
      const stems = segShape.intents.flatMap((i) => INTENT_BOOST[i] ?? []);
      const results = rank(index, seg, { synonyms, prior, limit: perPart, boostStems: stems, params });
      return { text: seg, results, conf: confidence(results, queryScale(index, seg, synonyms, params), { hit: nameHit(index, seg, results[0]?.doc, synonyms, params) }) };
    });
    const order = { high: 2, medium: 1, low: 0 };
    const worst = parts.reduce((a, p) => (order[p.conf.level] < order[a.level] ? p.conf : a), { level: "high", value: 1, clear: false });
    const results = parts.flatMap((p) => p.results);
    return { results, parts, shape, conf: worst, deep, text, brief: formatBrief({ parts, shape, conf: worst, total, keywords, deep, show }) };
  }

  const limit = deep ? 12 : maxCandidates;
  const results = rank(index, text, { synonyms, prior, limit, boostStems, params });
  const conf = results.length ? confidence(results, queryScale(index, text, synonyms, params), { hit: nameHit(index, text, results[0].doc, synonyms, params) }) : { level: "low", value: 0, clear: false };
  const brief = formatBrief({ results, shape, conf, total, keywords, deep, show });
  return { results, shape, conf, deep, text, brief };
}

/** Maps stems back to the first word in the prompt that produced them. */
export function displayWords(text) {
  const map = new Map();
  for (const w of words(text)) {
    const s = stem(w);
    if (!map.has(s)) map.set(s, w);
  }
  return (s) => map.get(s) ?? s;
}
