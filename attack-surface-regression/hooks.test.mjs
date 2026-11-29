// The three hooks a default install registers (hooks/hooks.json), run as real processes the way
// Claude Code runs them: JSON on stdin, JSON (or nothing) on stdout, exit 0 always.

import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { indexFile } from "../scripts/lib/index.mjs";
import { ABSENT_IDS, EXPECTED_IDS, ROOT, fixture, hook, isPosix, jsonl } from "./fixture.mjs";

test("hooks.json registers SessionStart, UserPromptSubmit and PostToolUse on the shipped scripts", () => {
  const hooks = JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
  assert.match(JSON.stringify(hooks.SessionStart), /session-start\.mjs/);
  assert.match(hooks.SessionStart[0].matcher, /startup/);
  assert.match(JSON.stringify(hooks.UserPromptSubmit), /prompt-submit\.mjs/);
  assert.match(JSON.stringify(hooks.PostToolUse), /post-tool\.mjs/);
  for (const tool of ["Skill", "Agent", "Workflow"]) assert.ok(hooks.PostToolUse[0].matcher.split("|").includes(tool), tool);
});

test("SessionStart indexes every component of a default install and adds a factual note", () => {
  const fx = fixture();
  const out = hook(fx, "session-start.mjs", { hook_event_name: "SessionStart", source: "startup", cwd: fx.project, session_id: "s1" });
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  const m = /^Conductor indexes the (\d+) installed skills, agents, commands and tools\./.exec(out.hookSpecificOutput.additionalContext);
  assert.ok(m, out.hookSpecificOutput.additionalContext);
  assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
  assert.equal(out.decision, undefined);
  const file = indexFile(fx.data, fx.project);
  assert.ok(existsSync(file), "one index cache for this project");
  const index = JSON.parse(readFileSync(file, "utf8"));
  assert.equal(Number(m[1]), index.n);
  const ids = index.docs.map((d) => d.id);
  for (const id of EXPECTED_IDS) assert.ok(ids.includes(id), `indexed: ${id}`);
  for (const id of ABSENT_IDS) assert.ok(!ids.includes(id), `not indexed: ${id}`);
  // The project's own .claude folder and the one in its parent folder (both this user's) are read.
  assert.equal(index.docs.find((d) => d.id === "release").plugin, "project");
  assert.equal(index.docs.find((d) => d.id === "team-helper").plugin, "project");
  // Resume, clear and compact refresh the same cache.
  for (const source of ["resume", "clear", "compact"]) {
    const again = hook(fx, "session-start.mjs", { hook_event_name: "SessionStart", source, cwd: fx.project, session_id: "s1" });
    assert.equal(again.hookSpecificOutput.additionalContext, out.hookSpecificOutput.additionalContext, source);
  }
});

test("UserPromptSubmit adds a routing note, never a decision, and remembers the suggestion", () => {
  const fx = fixture();
  const out = hook(fx, "prompt-submit.mjs", { prompt: "make an investor pitch deck for my startup", session_id: "p1", cwd: fx.project });
  assert.equal(out.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.match(ctx, /^Conductor routing \(local index of \d+ components; suggestions, Claude decides\):/);
  assert.match(ctx, /deckmaker:pitch-deck/);
  assert.match(ctx, /Match confidence: (high|medium|low)\./);
  assert.ok(ctx.length <= 2000, `${ctx.length} characters`);
  assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
  assert.equal(out.decision, undefined);
  assert.equal(out.continue, undefined);
  assert.equal(out.systemMessage, undefined, "showNote is off by default");
  assert.ok(existsSync(join(fx.data, "sessions", "p1.json")), "learning is on by default");
});

test("UserPromptSubmit stays quiet on replies, slash commands, empty and broken input", () => {
  const fx = fixture();
  assert.equal(hook(fx, "prompt-submit.mjs", { prompt: "ok thanks", session_id: "q1", cwd: fx.project }), undefined);
  assert.equal(hook(fx, "prompt-submit.mjs", { prompt: "yes", session_id: "q1", cwd: fx.project }), undefined);
  assert.equal(hook(fx, "prompt-submit.mjs", { prompt: "/deckmaker:export file.pptx", session_id: "q1", cwd: fx.project }), undefined);
  assert.equal(hook(fx, "prompt-submit.mjs", { prompt: "   ", session_id: "q1", cwd: fx.project }), undefined);
  assert.equal(hook(fx, "prompt-submit.mjs", {}), undefined);
  assert.equal(hook(fx, "prompt-submit.mjs", "this is not json"), undefined);
  assert.equal(hook(fx, "prompt-submit.mjs", ""), undefined);
});

test("UserPromptSubmit routes each part of a multi-part task and runs deep for /conductor:conduct", () => {
  const fx = fixture();
  const multi = hook(fx, "prompt-submit.mjs", { prompt: "build an investor pitch deck, then debug the stack trace errors", session_id: "m1", cwd: fx.project });
  const note = multi.hookSpecificOutput.additionalContext;
  assert.match(note, /^Part 1: /m);
  assert.match(note, /^Part 2: /m);
  assert.match(note, /Task shape: chain\./);
  assert.ok(note.length <= 2000);
  const deep = hook(fx, "prompt-submit.mjs", { prompt: "/conductor:conduct build an investor pitch deck", session_id: "m2", cwd: fx.project });
  assert.match(deep.hookSpecificOutput.additionalContext, /deckmaker:pitch-deck/);
});

test("UserPromptSubmit: showNote adds a one-line summary; learn=off remembers nothing", () => {
  const fx = fixture();
  const shown = hook(fx, "prompt-submit.mjs", { prompt: "make an investor pitch deck for my startup", session_id: "n1", cwd: fx.project }, { CLAUDE_PLUGIN_OPTION_SHOWNOTE: "true" });
  assert.match(shown.systemMessage, /^Conductor: \S+ task; suggested .+ \((high|medium|low) confidence\)\.$/);
  const quiet = hook(fx, "prompt-submit.mjs", { prompt: "make an investor pitch deck for my startup", session_id: "n2", cwd: fx.project }, { CLAUDE_PLUGIN_OPTION_LEARN: "off" });
  assert.match(quiet.hookSpecificOutput.additionalContext, /deckmaker:pitch-deck/);
  assert.ok(!existsSync(join(fx.data, "sessions", "n2.json")), "nothing remembered with learn off");
});

test("PostToolUse learns from the skills, agents and workflows Claude starts; learn=false records nothing", () => {
  const fx = fixture();
  hook(fx, "prompt-submit.mjs", { prompt: "please make an investor pitch deck", session_id: "u1", cwd: fx.project });
  assert.equal(hook(fx, "post-tool.mjs", { tool_name: "Skill", tool_input: { skill: "deckmaker:pitch-deck" }, session_id: "u1", cwd: fx.project }), undefined);
  const usageFile = join(fx.data, "usage.jsonl");
  let usage = jsonl(usageFile);
  assert.equal(usage.at(-1).id, "deckmaker:pitch-deck");
  assert.equal(usage.at(-1).tool, "Skill");
  assert.equal(usage.at(-1).suggested, true);
  assert.ok(readFileSync(join(fx.data, "cases.jsonl"), "utf8").includes("deckmaker:pitch-deck"), "a labelled case");
  assert.ok(JSON.parse(readFileSync(join(fx.data, "learned.json"), "utf8")).ids["deckmaker:pitch-deck"], "a usage prior");
  hook(fx, "post-tool.mjs", { tool_name: "Agent", tool_input: { subagent_type: "deckmaker:deck-reviewer" }, session_id: "u1", cwd: fx.project });
  hook(fx, "post-tool.mjs", { tool_name: "Skill", tool_input: { skill: "/deckmaker:export" }, session_id: "u1", cwd: fx.project });
  hook(fx, "post-tool.mjs", { tool_name: "Workflow", tool_input: { name: "conduct" }, session_id: "u1", cwd: fx.project });
  usage = jsonl(usageFile);
  assert.deepEqual(usage.slice(-3).map((u) => [u.tool, u.id]), [
    ["Agent", "deckmaker:deck-reviewer"],
    ["Skill", "deckmaker:export"],
    ["Workflow", "workflow:conduct"],
  ]);
  const before = readFileSync(usageFile, "utf8");
  hook(fx, "post-tool.mjs", { tool_name: "Skill", tool_input: { skill: "deckmaker:pitch-deck" }, session_id: "u1", cwd: fx.project }, { CLAUDE_PLUGIN_OPTION_LEARN: "false" });
  hook(fx, "post-tool.mjs", { tool_name: "Bash", tool_input: { command: "ls" }, session_id: "u1", cwd: fx.project });
  hook(fx, "post-tool.mjs", "this is not json");
  assert.equal(readFileSync(usageFile, "utf8"), before);
});

test("SessionStart starts a background tune once 20 new cases are learned", { timeout: 120_000 }, async () => {
  const fx = fixture();
  mkdirSync(fx.data, { recursive: true, mode: 0o700 });
  const now = Date.now();
  const cases = Array.from({ length: 20 }, (_, i) => JSON.stringify({ at: now + i, stems: ["investor", "pitch", "deck"], expect: ["deckmaker:pitch-deck"] }));
  writeFileSync(join(fx.data, "cases.jsonl"), `${cases.join("\n")}\n`, { mode: 0o600 });
  hook(fx, "session-start.mjs", { hook_event_name: "SessionStart", source: "startup", cwd: fx.project, session_id: "t1" });
  const params = join(fx.data, "params.json");
  const deadline = Date.now() + 100_000;
  while (!existsSync(params) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
  assert.ok(existsSync(params), "the detached tuner wrote params.json");
  const state = JSON.parse(readFileSync(params, "utf8"));
  assert.ok(state.lastTune?.at, "with a tuning record");
});

test("the data folder and every learning file are private to the user", { skip: !isPosix }, () => {
  const fx = fixture();
  hook(fx, "session-start.mjs", { hook_event_name: "SessionStart", source: "startup", cwd: fx.project, session_id: "v1" });
  hook(fx, "prompt-submit.mjs", { prompt: "please make an investor pitch deck", session_id: "v1", cwd: fx.project });
  hook(fx, "post-tool.mjs", { tool_name: "Skill", tool_input: { skill: "deckmaker:pitch-deck" }, session_id: "v1", cwd: fx.project });
  assert.equal(statSync(fx.data).mode & 0o777, 0o700, "data folder");
  for (const f of ["usage.jsonl", "learned.json", "cases.jsonl", join("sessions", "v1.json")]) assert.equal(statSync(join(fx.data, f)).mode & 0o077, 0, f);
  assert.equal(statSync(indexFile(fx.data, fx.project)).mode & 0o077, 0, "index cache");
});
