// The default options, and the learning loops that a default install runs (learn is on by default).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { readConfig } from "../scripts/lib/config.mjs";
import { buildIndex } from "../scripts/lib/index.mjs";
import { DEFAULT_PARAMS } from "../scripts/lib/rank.mjs";
import { route } from "../scripts/lib/route.mjs";
import { loadParams, rollback, tuneAndSave } from "../scripts/lib/tune.mjs";
import { casesSince, learnedSynonymGroups, priorFor, recordUse, rememberSuggestion, usageStats } from "../scripts/lib/usage.mjs";
import { ROOT, tmp } from "./fixture.mjs";

test("default options match plugin.json and are bounded", () => {
  assert.deepEqual(readConfig({}), { maxCandidates: 5, minWords: 4, learn: true, showNote: false });
  const declared = JSON.parse(readFileSync(join(ROOT, ".claude-plugin", "plugin.json"), "utf8")).userConfig;
  assert.deepEqual(Object.fromEntries(Object.entries(declared).map(([k, v]) => [k, v.default])), { maxCandidates: 5, minWords: 4, learn: true, showNote: false });
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_MAXCANDIDATES: "99" }).maxCandidates, 12);
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_MAXCANDIDATES: "0" }).maxCandidates, 1);
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_MINWORDS: "x" }).minWords, 4);
  for (const off of ["false", "0", "no", "off", "OFF"]) assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_LEARN: off }).learn, false, off);
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_LEARN: "true" }).learn, true);
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_SHOWNOTE: "true" }).showNote, true);
  assert.equal(DEFAULT_PARAMS.learnedSynonyms, true);
});

test("learning: a used component gets a prior; repeated misses become a synonym; stats count uses", () => {
  const dir = join(tmp(), "data");
  rememberSuggestion(dir, "s", { ids: ["a:x"], prompt: "make slides for the board", at: 1000 });
  const r = recordUse(dir, { sessionId: "s", id: "a:x", tool: "Skill", at: 2000, nameStems: ["deck"] });
  assert.deepEqual({ suggested: r.suggested, rank: r.rank }, { suggested: true, rank: 1 });
  assert.ok(priorFor(dir, "slides for the board", 3000)("a:x") > 0);
  assert.equal(priorFor(dir, "slides for the board", 3000)("never:used"), 0);
  for (let i = 0; i < 3; i++) {
    rememberSuggestion(dir, `m${i}`, { ids: [], prompt: "make slides now", at: 10_000 + i * 10 });
    recordUse(dir, { sessionId: `m${i}`, id: `d:${i}`, tool: "Skill", at: 10_001 + i * 10, nameStems: ["deck"] });
  }
  assert.ok(learnedSynonymGroups(dir).some(([a, b]) => a === "slid" && b === "deck"), "promoted after 3 misses");
  assert.equal(casesSince(dir, 0), 4);
  const s = usageStats(dir);
  assert.equal(s.total, 4);
  assert.equal(s.suggested, 1);
  assert.equal(s.top1, 1);
});

test("the tuner keeps a versioned record and rollback undoes only accepted tunes", () => {
  const dir = join(tmp(), "data");
  const E = (id, description) => ({ id, kind: "skill", plugin: id.split(":")[0], description, whenToUse: "", triggers: [], argHint: "", keywords: [], aliases: [], modelInvocable: true, userInvocable: true });
  const index = buildIndex([E("deck:pitch", "Build investor pitch decks."), E("eng:debug", "Debug errors and stack traces.")]);
  const seedCases = [{ prompt: "make an investor pitch deck", expect: ["deck:pitch"] }, { prompt: "debug these stack trace errors", expect: ["eng:debug"] }, { prompt: "ok", skip: true }];
  const res = tuneAndSave(dir, { index, seedCases, learnedCases: [], timeBudgetMs: 2000 });
  assert.equal(typeof res.accepted, "boolean");
  const { state } = loadParams(dir);
  assert.ok(state.lastTune?.at);
  assert.equal(state.history.length, 1);
  const rb = rollback(dir);
  assert.equal(rb.rolledBack, res.accepted);
});

test("routing: skips replies and slash commands, caps long prompts, splits independent parts", () => {
  const E = (id, description) => ({ id, kind: "skill", plugin: id.split(":")[0], description, whenToUse: "", triggers: [], argHint: "", keywords: [], aliases: [], modelInvocable: true, userInvocable: true });
  const index = buildIndex([E("deck:pitch", "Build investor pitch decks."), E("eng:debug", "Debug errors and stack traces."), E("mail:send", "Write launch emails.")]);
  const opts = { index, synonyms: new Map() };
  assert.deepEqual(route("thanks", opts), { skip: "trivial" });
  assert.deepEqual(route("/deck:pitch now please", opts), { skip: "slash-command" });
  assert.deepEqual(route("", opts), { skip: "empty" });
  const one = route("make an investor pitch deck please", opts);
  assert.equal(one.results[0].doc.id, "deck:pitch");
  assert.ok(one.brief.length <= 2000);
  const many = route("1. build an investor pitch deck\n2. debug the stack trace errors\n3. write the launch emails", opts);
  assert.equal(many.parts.length, 3);
  assert.equal(many.shape.kind, "parallel");
  assert.ok(route("debug error ".repeat(5000), opts).text.length <= 8000);
});
