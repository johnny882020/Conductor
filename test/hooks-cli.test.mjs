import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { main } from "../scripts/cli.mjs";
import { indexFile } from "../scripts/lib/index.mjs";
import { fakeClaudeHome, tmp } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const { home, claude } = fakeClaudeHome();
const data = tmp("conductor-hookdata-");
const env = { ...process.env, CONDUCTOR_CLAUDE_HOME: claude, CONDUCTOR_DATA: data, CLAUDE_PROJECT_DIR: home, CLAUDE_PLUGIN_DATA: "" };

function hook(script, input, extraEnv = {}) {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", script)], { input: typeof input === "string" ? input : JSON.stringify(input), env: { ...env, ...extraEnv }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : undefined;
}

test("SessionStart builds the index and adds a factual note", () => {
  const out = hook("session-start.mjs", { hook_event_name: "SessionStart", source: "startup", cwd: home });
  assert.equal(out.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(out.hookSpecificOutput.additionalContext, /^Conductor indexes the \d+ installed/);
  assert.ok(existsSync(indexFile(data, home)), "one index cache per project");
});

test("UserPromptSubmit adds a routing note, never a permission decision, and skips trivial prompts", () => {
  const out = hook("prompt-submit.mjs", { prompt: "make an investor pitch deck for my startup", session_id: "t1", cwd: home });
  const ctx = out.hookSpecificOutput.additionalContext;
  assert.match(ctx, /deckmaker:pitch-deck/);
  assert.ok(ctx.length <= 2000);
  assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
  assert.equal(out.decision, undefined);
  assert.equal(out.systemMessage, undefined);
  assert.equal(hook("prompt-submit.mjs", { prompt: "ok thanks", session_id: "t1" }), undefined);
  assert.equal(hook("prompt-submit.mjs", { prompt: "/deckmaker:export file.pptx" }), undefined);
  assert.equal(hook("prompt-submit.mjs", {}), undefined);
  assert.equal(hook("prompt-submit.mjs", "this is not json"), undefined, "bad input fails open");
  const shown = hook("prompt-submit.mjs", { prompt: "make an investor pitch deck for my startup", session_id: "t2" }, { CLAUDE_PLUGIN_OPTION_SHOWNOTE: "true" });
  assert.match(shown.systemMessage, /^Conductor: /);
});

test("PostToolUse learns from what Claude started; learn=false records nothing", () => {
  hook("prompt-submit.mjs", { prompt: "please make an investor pitch deck", session_id: "t3" });
  assert.equal(hook("post-tool.mjs", { tool_name: "Skill", tool_input: { skill: "deckmaker:pitch-deck" }, session_id: "t3" }), undefined);
  const usage = readFileSync(join(data, "usage.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual({ id: usage.at(-1).id, suggested: usage.at(-1).suggested, rank: usage.at(-1).rank }, { id: "deckmaker:pitch-deck", suggested: true, rank: 1 });
  assert.ok(readFileSync(join(data, "cases.jsonl"), "utf8").includes("deckmaker:pitch-deck"));
  const before = readFileSync(join(data, "usage.jsonl"), "utf8");
  hook("post-tool.mjs", { tool_name: "Skill", tool_input: { skill: "x" }, session_id: "t3" }, { CLAUDE_PLUGIN_OPTION_LEARN: "false" });
  hook("post-tool.mjs", { tool_name: "Bash", tool_input: { command: "ls" } });
  assert.equal(readFileSync(join(data, "usage.jsonl"), "utf8"), before);
});

test("hook latency: prompt-submit p95 under 300 ms on the real catalog size", () => {
  const times = [];
  for (let i = 0; i < 8; i++) {
    const t = performance.now();
    hook("prompt-submit.mjs", { prompt: `debug the failing stack trace number ${i}`, session_id: "perf" });
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  assert.ok(times[Math.floor(times.length * 0.95) - 1] < 300, `p95 ${times.at(-2)} ms`);
});

test("CLI: every command runs", async () => {
  const saved = { ...process.env };
  Object.assign(process.env, { CONDUCTOR_CLAUDE_HOME: claude, CONDUCTOR_DATA: data, CLAUDE_PROJECT_DIR: home });
  try {
    const lines = [];
    const out = (s) => lines.push(s);
    assert.equal(await main(["index"], out), 0);
    assert.equal(await main(["route", "make", "a", "pitch", "deck", "for", "investors"], out), 0);
    assert.match(lines.at(-1), /deckmaker:pitch-deck/);
    assert.equal(await main(["route", "--json", "make", "a", "pitch", "deck", "for", "investors"], out), 0);
    assert.equal(JSON.parse(lines.at(-1)).candidates[0].id, "deckmaker:pitch-deck");
    assert.equal(await main(["route", "--deep", "pitch", "deck"], out), 0);
    assert.equal(await main(["route", "ok"], out), 0);
    assert.match(lines.at(-1), /Skipped/);
    assert.equal(await main(["route"], out), 2);
    assert.equal(await main(["doctor"], out), 0);
    assert.ok(lines.some((l) => /Found \d+ components/.test(l)));
    assert.equal(await main(["stats"], out), 0);
    assert.equal(await main(["bench"], out), 0);
    assert.equal(await main(["synonyms", "add", "deck,slides"], out), 0);
    assert.equal(await main(["synonyms", "add"], out), 2);
    assert.equal(await main(["synonyms", "add", "lonely"], out), 2);
    assert.equal(await main(["cases", "add", "make slides", "deckmaker:pitch-deck"], out), 0);
    assert.equal(await main(["cases", "add"], out), 2);
    assert.equal(await main(["report"], out), 0);
    assert.equal(await main(["report", "--json"], out), 0);
    assert.ok(JSON.parse(lines.at(-1)).seed);
    assert.equal(await main(["tune", "--quiet"], out), 0);
    assert.equal(await main(["rollback"], out), 0);
    const cat = join(tmp(), "cat.json");
    assert.equal(await main(["export-catalog", cat], out), 0);
    assert.ok(JSON.parse(readFileSync(cat, "utf8")).every((e) => !("path" in e)));
    assert.equal(await main(["export-catalog"], out), 2);
    assert.equal(await main([], out), 0);
    assert.equal(await main(["nope"], out), 2);
  } finally {
    process.env = saved;
  }
});
