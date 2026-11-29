import assert from "node:assert/strict";
import { test } from "node:test";
import { compact, formatBrief, MAX_BRIEF_CHARS, sessionNote } from "../scripts/lib/brief.mjs";
import { readConfig } from "../scripts/lib/config.mjs";
import { buildIndex } from "../scripts/lib/index.mjs";
import { confidence, DEFAULT_PARAMS, keywordsFor, nameHit, queryScale, queryTerms, rank, synonymMap, withDefaults } from "../scripts/lib/rank.mjs";
import { displayWords, loadSynonyms, route, slashCommand } from "../scripts/lib/route.mjs";
import { loadCatalogIndex } from "./routing/bench.mjs";
import { segments, taskShape } from "../scripts/lib/shape.mjs";

const E = (id, description, extra = {}) => ({ id, kind: "skill", plugin: id.split(":")[0], description, whenToUse: "", triggers: [], argHint: "", keywords: [], aliases: [], modelInvocable: true, userInvocable: true, ...extra });
const index = buildIndex([
  E("deck:pitch-deck", "Build investor pitch decks as PowerPoint files.", { triggers: ["pitch deck"] }),
  E("eng:debug", "Structured debugging: reproduce, isolate and fix errors and stack traces."),
  E("eng:review", "Review a pull request for bugs and style."),
  E("mail:outreach", "Write cold email sequences for sales outreach."),
  E("user:only", "Release a new version of the package.", { modelInvocable: false }),
  E("x:research", "Deep research across many sources with citations."),
  { ...E("mcp__plugin_db_pg", "pg tools (MCP server from the db plugin)"), kind: "mcp" },
  { ...E("Explore", "Search the codebase broadly."), kind: "agent", plugin: "built-in" },
]);

test("rank: best match first, matched terms, phrase boost, kinds filter, limit", () => {
  const r = rank(index, "make a pitch deck for investors");
  assert.equal(r[0].doc.id, "deck:pitch-deck");
  assert.ok(r[0].phraseHits >= 1);
  assert.ok(r[0].matched.includes("deck"));
  assert.equal(rank(index, "fix this stack trace error")[0].doc.id, "eng:debug");
  assert.equal(rank(index, "the and of").length, 0, "stopwords only");
  assert.equal(rank(index, "deck", { kinds: ["agent"] }).length, 0);
  assert.equal(rank(index, "review deck debug email", { limit: 2 }).length, 2);
});

test("rank: synonyms, user-only penalty, intent boost, prior, params", () => {
  const syn = synonymMap([["slides", "deck"]]);
  assert.equal(rank(index, "make slides", { synonyms: syn })[0].doc.id, "deck:pitch-deck");
  assert.equal(rank(index, "make slides").length, 0);
  assert.equal(queryTerms("slides", syn).get("deck"), DEFAULT_PARAMS.synWeight);
  assert.equal(queryTerms("slides", syn, 0).has("deck"), false);
  const plain = rank(index, "release package version")[0];
  assert.equal(plain.doc.id, "user:only");
  const boosted = rank(index, "sources", { boostStems: ["research"] })[0];
  assert.equal(boosted.doc.id, "x:research");
  const prior = (id) => (id === "eng:review" ? 50 : 0);
  assert.equal(rank(index, "bugs debug review", { prior })[0].doc.id, "eng:review");
  const p = withDefaults({ fields: { desc: 9 }, kind: { mcp: 1 } });
  assert.equal(p.fields.desc, 9);
  assert.equal(p.fields.name, DEFAULT_PARAMS.fields.name);
  assert.equal(p.kind.mcp, 1);
  assert.ok(rank(index, "pg tools", { params: p })[0].score > rank(index, "pg tools")[0].score);
});

test("confidence and keywords", () => {
  const r = rank(index, "pitch deck");
  assert.equal(confidence(r, queryScale(index, "pitch deck")).level, "high");
  assert.deepEqual(confidence([], 1), { level: "low", value: 0, clear: false });
  assert.equal(confidence([{ score: 0.1, phraseHits: 0 }], 10, { hit: true }).level, "medium", "a rare name hit lifts low to medium");
  assert.equal(confidence([{ score: 9, phraseHits: 0 }, { score: 2, phraseHits: 0 }], 10).clear, true);
  assert.equal(confidence([{ score: 9, phraseHits: 0 }, { score: 8.5, phraseHits: 0 }], 10).clear, false);
  const catalog = loadCatalogIndex();
  const pptx = catalog.docs.find((d) => d.id === "anthropic-skills:pptx");
  assert.equal(nameHit(catalog, "create a powerpoint presentation about our results", pptx, loadSynonyms()), true, "rare synonym in the name");
  assert.equal(nameHit(catalog, "what is a good name for a cat", pptx, loadSynonyms()), false);
  assert.equal(nameHit(index, "the", index.docs[0]), false);
  assert.equal(nameHit(index, "pitch", undefined), false);
  assert.equal(confidence([{ score: 0.1, phraseHits: 0 }], 10).level, "low");
  assert.equal(confidence([{ score: 3, phraseHits: 0 }], 10).level, "medium");
  assert.deepEqual(keywordsFor("tune my grandfather's piano tuning piano"), ["tune", "grandfather", "piano"]);
  assert.equal(queryScale(index, ""), 1);
});

test("shape: trivial, single, chain, parallel, research, review, code", () => {
  assert.equal(taskShape("ok").kind, "trivial");
  assert.equal(taskShape("yes go ahead").kind, "trivial");
  assert.equal(taskShape("two words").kind, "trivial");
  assert.equal(taskShape("make a pitch deck for my bakery").kind, "single");
  assert.equal(taskShape("fix the login bug then add a test for it").kind, "chain");
  assert.equal(taskShape("build a landing page, write launch emails and make a pitch deck").kind, "parallel");
  assert.equal(taskShape("summarise each of the reports in this folder").kind, "parallel");
  assert.equal(taskShape("1. summarise this\n2. draft a reply\n").kind, "parallel");
  assert.equal(taskShape("research the market for oat milk in Spain").kind, "research");
  assert.equal(taskShape("review the wording of our homepage").kind, "review");
  assert.equal(taskShape("the parser in main.ts is slow").kind, "code-change");
  assert.deepEqual(segments("- a thing here\n- another thing"), ["a thing here", "another thing"]);
  assert.ok(taskShape("make a pitch deck for my bakery").advice.length > 10);
});

test("brief: content, per-part lists, user-only note, low confidence, size cap", () => {
  const results = rank(index, "release package version");
  const b = formatBrief({ results, shape: taskShape("release the package version now"), conf: { level: "low", value: 0.05 }, total: 8, keywords: ["release"] });
  assert.match(b, /^Conductor routing \(local index of 8/);
  assert.match(b, /user:only \(skill\)/);
  assert.match(b, /Only the user can start it/);
  assert.match(b, /SearchPlugins with keywords "release"/);
  assert.doesNotMatch(formatBrief({ results, conf: { level: "low", value: 0.2 }, total: 8 }), /SearchPlugins/, "a weak but real match does not say nothing fits");
  const clear = formatBrief({ results: rank(index, "pitch deck debug review"), conf: { level: "high", value: 0.9, clear: true }, total: 8 });
  assert.match(clear, /An installed skill is built for this task:/);
  assert.match(clear, /Alternatives if it does not fit: /);
  assert.ok(clear.length < 500, `clear-winner note is short (${clear.length})`);
  const many = Array.from({ length: 40 }, () => rank(index, "deck")[0]);
  assert.ok(formatBrief({ results: many, conf: { level: "high" }, total: 8 }).length <= MAX_BRIEF_CHARS);
  const parts = [{ text: "x".repeat(300), results: Array.from({ length: 30 }, () => rank(index, "deck")[0]) }, { text: "nothing", results: [] }];
  const pb = formatBrief({ parts, conf: { level: "medium" }, total: 8 });
  assert.ok(pb.length <= MAX_BRIEF_CHARS);
  assert.match(pb, /Part 2: "nothing"\n {2}- no installed component fits/);
  const pc = formatBrief({ parts: [{ text: "deck", results: rank(index, "pitch deck debug"), conf: { clear: true } }], conf: { level: "high" }, total: 8 });
  assert.match(pc, /Alternatives if it does not fit/);
  assert.equal(compact("one two three four", 9), "one two…");
  assert.equal(compact("short", 10), "short");
  assert.match(sessionNote(5), /indexes the 5 installed/);
  assert.ok(sessionNote(5).length < 400, "session note stays short");
  assert.doesNotMatch(sessionNote(5), /you must/i);
});

test("route: skip rules, conduct mode, multi-part, display words", () => {
  const syn = new Map();
  assert.deepEqual(route("ok", { index, synonyms: syn }), { skip: "trivial" });
  assert.deepEqual(route("/commit please", { index, synonyms: syn }), { skip: "slash-command" });
  assert.deepEqual(route("   ", { index, synonyms: syn }), { skip: "empty" });
  assert.deepEqual(route("/conductor:conduct", { index, synonyms: syn }), { skip: "empty" });
  const deep = route("/conductor:conduct ultra pitch deck", { index, synonyms: syn });
  assert.equal(deep.deep, true);
  assert.equal(deep.text, "pitch deck");
  const multi = route("build a pitch deck, write cold emails and fix the stack trace error", { index, synonyms: syn });
  assert.equal(multi.shape.kind, "parallel");
  assert.equal(multi.parts.length, 3);
  assert.match(multi.brief, /Part 1:/);
  const none = route("tune my grandfather's piano please", { index, synonyms: syn });
  assert.equal(none.conf.level, "low");
  assert.deepEqual(slashCommand("/a:b rest"), { command: "a:b", rest: "rest" });
  assert.equal(slashCommand("no"), undefined);
  assert.equal(displayWords("Reviewing decks")("review"), "reviewing");
  assert.equal(displayWords("x")("zzz"), "zzz");
});

test("config: defaults, bounds, booleans", () => {
  assert.deepEqual(readConfig({}), { maxCandidates: 5, minWords: 4, learn: true, showNote: false });
  const c = readConfig({ CLAUDE_PLUGIN_OPTION_MAXCANDIDATES: "99", CLAUDE_PLUGIN_OPTION_MINWORDS: "x", CLAUDE_PLUGIN_OPTION_LEARN: "false", CLAUDE_PLUGIN_OPTION_SHOWNOTE: "1" });
  assert.deepEqual(c, { maxCandidates: 12, minWords: 4, learn: false, showNote: true });
});
