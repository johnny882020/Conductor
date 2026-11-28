// Task-shape heuristics: what kind of work a prompt is, and how to approach it.
// Deterministic; used to suggest a plan shape and to nudge ranking toward matching components.

import { words } from "./text.mjs";

const ACK = /^(y|yes|yep|yeah|ok|okay|sure|go|go ahead|do it|continue|proceed|thanks|thank you|thx|no|nope|stop|done|great|perfect|cool|nice|lgtm)[.! ]*$/i;

const SIGNALS = {
  research: /\b(research|investigate|compare|comparison|landscape|market size|literature|survey|sources|find out|deep dive|analy[sz]e the market|state of the art)\b/i,
  review: /\b(review|audit|critique|assess|evaluate|check (?:my|this|the)|feedback on|look over|proofread)\b/i,
  code: /\b(bug|fix|error|exception|stack ?trace|traceback|refactor|implement|function|class|module|endpoint|compile|build fails?|test(?:s|ing)?|lint|typecheck|pull request|\bpr\b|commit|branch|repo|api)\b|\.(?:ts|js|py|go|rs|java|rb|cs|tsx|jsx|sql|ya?ml|json)\b/i,
  create: /\b(write|draft|create|make|design|generate|build|produce|compose)\b/i,
  data: /\b(csv|spreadsheet|excel|xlsx|dataset|sql|query|dashboard|chart|metrics|kpi)\b/i,
};

/** Intent -> name stems that deserve a small boost when that intent is present. */
export const INTENT_BOOST = {
  research: ["research", "investigat", "compar"],
  review: ["review", "audit", "critiqu", "check"],
  code: ["debug", "test", "fix", "code"],
  data: ["data", "analyz", "query", "sql", "viz", "dashboard"],
};

const VERBS = "write|draft|make|build|create|design|generate|produce|compose|research|investigate|analy[sz]e|compare|review|audit|check|fix|debug|refactor|implement|add|update|migrate|deploy|test|plan|prepare|set up|schedule|send|email|summari[sz]e|translate|find|search|clean up|optimi[sz]e|document|publish|launch|run";
const SPLIT = new RegExp(`\\s*(?:;|\\band then\\b|\\bthen\\b|\\bafter that\\b|,\\s*(?:and\\s+)?(?=(?:${VERBS})\\b)|\\band\\s+(?=(?:${VERBS})\\b)|\\balso\\s+(?=(?:${VERBS})\\b))\\s*`, "i");

/** Splits a prompt into its parts: list lines, or clauses that each start with an action verb. */
export function segments(text) {
  const lines = String(text ?? "").split(/\n/).map((l) => l.trim()).filter(Boolean);
  const listed = lines.filter((l) => /^(?:\d+[.)]|[-*•])\s+\S/.test(l)).map((l) => l.replace(/^(?:\d+[.)]|[-*•])\s+/, ""));
  if (listed.length >= 2) return listed;
  return String(text ?? "")
    .split(SPLIT)
    .map((s) => s.trim().replace(/^(?:and|also|then)\s+/i, ""))
    .filter((s) => words(s).length >= 2);
}

/**
 * Classifies a prompt. Returns {kind, intents, parts, words, advice}.
 * kind: trivial | single | chain | parallel | research | review | code-change
 */
export function taskShape(prompt, { minWords = 4 } = {}) {
  const text = String(prompt ?? "").trim();
  const ws = words(text);
  if (!text || ACK.test(text) || ws.length < minWords) return { kind: "trivial", intents: [], parts: 1, segments: [], words: ws.length, advice: "" };

  const intents = Object.entries(SIGNALS)
    .filter(([, re]) => re.test(text))
    .map(([k]) => k);

  // Independent parts: numbered or bulleted lines, "; " separated clauses, or "for each/every/all".
  const listLines = text.split(/\n/).filter((l) => /^\s*(?:\d+[.)]|[-*•])\s+\S/.test(l)).length;
  const clauses = text.split(/;|\band also\b|\bas well as\b/i).filter((c) => words(c).length >= 3).length;
  const fanOut = /\b(for each|for every|each of|every one of|all (?:the |of the )?\w+s\b|in parallel|at the same time|simultaneously)\b/i.test(text);
  const sequence = /\b(then|after that|afterwards|next|finally|once (?:that|it)'?s? done|followed by)\b/i.test(text);
  const segs = segments(text);
  const parts = Math.max(1, listLines, clauses, segs.length);

  let kind = "single";
  if (fanOut || listLines >= 2 || (parts >= 3 && !sequence)) kind = "parallel";
  else if (parts >= 2) kind = "chain";
  else if (intents.includes("research")) kind = "research";
  else if (intents.includes("review")) kind = "review";
  else if (intents.includes("code")) kind = "code-change";

  return { kind, intents, parts, segments: parts > 1 ? segs : [text], words: ws.length, advice: ADVICE[kind] };
}

const ADVICE = {
  single: "Likely one skill or tool; load the best match and do the task.",
  chain: "Sequential steps; run the matching component for each step in order, passing results along.",
  parallel: "Independent parts; consider one background subagent per part (Agent tool), each with a self-contained brief, then merge and check the results.",
  research: "Research task; a research skill or parallel research subagents fit, with sources cited.",
  review: "Review task; a reviewer skill or agent fits; give it the material itself, not your conclusions.",
  "code-change": "Code change; reproduce or locate first, make the change, then run the tests.",
  trivial: "",
};
