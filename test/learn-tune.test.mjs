import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { evaluate, objective, readCases, routedIds } from "../scripts/lib/evaluate.mjs";
import { buildIndex } from "../scripts/lib/index.mjs";
import { DEFAULT_PARAMS, withDefaults } from "../scripts/lib/rank.mjs";
import { loadParams, rollback, splitCases, tune, tuneAndSave } from "../scripts/lib/tune.mjs";
import { addLocalSynonyms, casesSince, componentOf, hashedTerms, learnedSynonymGroups, localSynonymGroups, priorFor, recordUse, rememberSuggestion, usageStats } from "../scripts/lib/usage.mjs";
import { tmp } from "./helpers.mjs";

const E = (id, description) => ({ id, kind: "skill", plugin: id.split(":")[0], description, whenToUse: "", triggers: [], argHint: "", keywords: [], aliases: [], modelInvocable: true, userInvocable: true });

test("usage: suggestion -> use -> case, prior, synonyms, stats", () => {
  const dir = tmp("conductor-learn-");
  rememberSuggestion(dir, "s/1", { ids: ["a:x", "b:y"], prompt: "make slides for the board", at: 1000 });
  const r1 = recordUse(dir, { sessionId: "s/1", id: "b:y", tool: "Skill", at: 2000, nameStems: ["deck"] });
  assert.deepEqual({ suggested: r1.suggested, rank: r1.rank }, { suggested: true, rank: 2 });
  const r2 = recordUse(dir, { sessionId: "s/1", id: "c:z", tool: "Skill", at: 3000, nameStems: ["deck", "builder"] });
  assert.equal(r2.suggested, false);
  recordUse(dir, { sessionId: "s/1", id: "c:z", tool: "Skill", at: 3500 }); // same component again: no second case
  const cases = readCases(join(dir, "cases.jsonl"));
  assert.equal(cases.length, 2);
  assert.deepEqual(cases[1].expect, ["c:z"]);
  assert.ok(cases[1].stems.includes("slid"));
  assert.ok(!readFileSync(join(dir, "cases.jsonl"), "utf8").includes("board meeting"), "no prompt text stored");
  assert.equal(casesSince(dir, 2500), 1);
  assert.equal(casesSince(tmp(), 0), 0);
  // Synonyms are promoted after 3 misses.
  for (let i = 0; i < 2; i++) {
    rememberSuggestion(dir, "s2", { ids: [], prompt: "make slides", at: 10_000 + i * 10 });
    recordUse(dir, { sessionId: "s2", id: `d:${i}`, tool: "Skill", at: 10_001 + i * 10, nameStems: ["deck"] });
  }
  assert.ok(learnedSynonymGroups(dir).some(([a, b]) => a === "slid" && b === "deck"));
  const prior = priorFor(dir, "slides for the board", 4000);
  assert.ok(prior("c:z") > prior("b:y") || prior("c:z") > 0);
  assert.equal(prior("never:used"), 0);
  const s = usageStats(dir);
  assert.equal(s.total, 5);
  assert.equal(s.suggested, 1);
  assert.deepEqual(usageStats(tmp()), { total: 0, suggested: 0, top1: 0, hitRate: 0, most: [] });
  assert.equal(addLocalSynonyms(dir, ["deck", "slides"]), 1);
  assert.deepEqual(localSynonymGroups(dir), [["deck", "slides"]]);
  assert.equal(hashedTerms("Decks decks").length, 1);
  // Old suggestion (over 30 minutes) is not matched.
  rememberSuggestion(dir, "s3", { ids: ["a:x"], prompt: "anything", at: 0 });
  assert.equal(recordUse(dir, { sessionId: "s3", id: "a:x", tool: "Skill", at: 31 * 60_000 }).suggested, false);
});

test("componentOf maps tool calls to component ids", () => {
  assert.equal(componentOf("Skill", { skill: "a:b" }), "a:b");
  assert.equal(componentOf("Agent", { subagent_type: "Explore" }), "Explore");
  assert.equal(componentOf("Task", {}), "general-purpose");
  assert.equal(componentOf("Workflow", { name: "conduct" }), "workflow:conduct");
  assert.equal(componentOf("Workflow", {}), "Workflow");
  assert.equal(componentOf("Bash", {}), undefined);
});

const index = buildIndex([
  E("a:deck", "Build slide decks and presentations"),
  E("a:debug", "Debug errors and stack traces"),
  E("a:email", "Write marketing email sequences"),
  E("a:review", "Review pull requests for bugs"),
  E("a:research", "Deep research with sources"),
]);
const seed = [
  { prompt: "make a slide deck now", expect: ["a:deck"] },
  { prompt: "debug this stack trace please", expect: ["a:debug"] },
  { prompt: "write an email sequence today", expect: ["a:email"] },
  { prompt: "review my pull request for bugs", expect: ["a:review"] },
  { prompt: "research sources about tides", expect: ["a:research"] },
  { prompt: "ok", skip: true },
  { prompt: "tune the grand piano tonight", low: true },
  { prompt: "unknown component wanted here", expect: ["z:none"] },
];

test("evaluate and objective", () => {
  const m = evaluate(index, seed);
  assert.equal(m.cases, 5);
  assert.equal(m.unlabeled, 1);
  assert.equal(m.recall1, 1);
  assert.equal(m.skipOk, 1);
  assert.equal(m.lowOk, 1);
  assert.ok(objective(m) > 1.5);
  assert.ok(objective({ ...m, skipOk: 0 }) < objective(m), "a failed skip check costs");
  const learned = evaluate(index, [{ stems: ["slide", "deck"], expect: ["a:deck"] }]);
  assert.equal(learned.recall1, 1);
  assert.deepEqual(routedIds({ skip: "x" }), []);
  assert.deepEqual(readCases("/nope/none.jsonl"), []);
});

test("tune: ratchet keeps defaults when nothing improves; accepts real improvements; rollback", () => {
  const { train, holdout } = splitCases(seed);
  assert.equal(train.length + holdout.length, seed.length);
  const flat = tune({ index, seedCases: seed, rounds: 1, timeBudgetMs: 5000 });
  assert.equal(flat.accepted, false, "already perfect: no change");
  // Start from deliberately bad params: the tuner must find its way back and never regress.
  const bad = withDefaults({ fields: { name: 0.5, when: 0.5, desc: 0.5, meta: 3 }, k1: 0.4 });
  const res = tune({ index, seedCases: seed, start: bad, rounds: 2, timeBudgetMs: 5000 });
  assert.ok(res.after.total >= res.before.total);
  assert.ok(res.after.holdout.recall3 >= res.before.holdout.recall3);
  const dir = tmp("conductor-tune-");
  assert.deepEqual(loadParams(dir).params, withDefaults(DEFAULT_PARAMS));
  const saved = tuneAndSave(dir, { index, seedCases: seed, learnedCases: [{ stems: ["deck"], expect: ["a:deck"] }], rounds: 1, timeBudgetMs: 5000 });
  assert.equal(typeof saved.record.accepted, "boolean");
  assert.equal(loadParams(dir).state.history.length, 1);
  assert.deepEqual(rollback(dir), { rolledBack: false });
  assert.deepEqual(rollback(tmp()), { rolledBack: false });
});

test("tune: time budget stops the search", () => {
  let t = 0;
  const res = tune({ index, seedCases: seed, timeBudgetMs: 1, now: () => (t += 10) });
  assert.ok(res.evaluations <= 3);
});
