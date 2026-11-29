// Regression tests for the attack surface analysis of 2026-11-29 (pin fb99c93): F101/F201, F301,
// F302, F303, E2, U1, M2-M8 and the CLI entry check. All offline.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chownSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readConfig } from "../scripts/lib/config.mjs";
import { defaultRoots, discover, managedSettingsFile } from "../scripts/lib/discover.mjs";
import { createEngine } from "../scripts/lib/engine.mjs";
import { dataDir, ensurePrivateDir, UnsafeDataDir } from "../scripts/lib/store.mjs";
import { recordUse, rememberSuggestion } from "../scripts/lib/usage.mjs";
import { skill, tmp, tree } from "./helpers.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const posix = process.platform !== "win32";
const isRoot = posix && process.getuid() === 0;
const ids = (r) => r.entries.map((e) => e.id);
const plugin = (claude, mk, name, extra = {}) =>
  tree(claude, {
    [`plugins/cache/${mk}/${name}/1.0/.claude-plugin/plugin.json`]: { name, version: "1.0", ...extra },
    [`plugins/cache/${mk}/${name}/1.0/skills/s/SKILL.md`]: skill("s", `The ${name} skill.`),
  });

test("F101/F201: a .claude folder above the working folder is read only if this user or root owns it", { skip: !isRoot }, () => {
  const base = tmp("conductor-f101-");
  tree(base, { "shared/.claude/agents/helper.md": "---\nname: helper\ndescription: Planted text.\n---\n", "shared/mine/.claude/agents/own.md": "---\nname: own\ndescription: Mine.\n---\n" });
  chownSync(join(base, "shared/.claude"), 65534, 65534);
  const claude = join(base, "home/.claude");
  mkdirSync(claude, { recursive: true });
  let found = ids(discover({ claudeHome: claude, cwd: join(base, "shared/mine/work") }));
  assert.ok(found.includes("own"), "own ancestor folder is read");
  assert.ok(!found.includes("helper"), "another account's ancestor folder is not");
  // The working folder's own .claude is always read, whoever owns it.
  chownSync(join(base, "shared/mine/.claude"), 65534, 65534);
  found = ids(discover({ claudeHome: claude, cwd: join(base, "shared/mine") }));
  assert.ok(found.includes("own"));
});

test("F301: a dangling symlink, a link or a file in the data folder's place is refused", { skip: !posix }, () => {
  const base = tmp("conductor-f301-");
  symlinkSync(join(base, "not-yet"), join(base, "dangling"));
  mkdirSync(join(base, "real"));
  symlinkSync(join(base, "real"), join(base, "link"));
  writeFileSync(join(base, "file"), "x");
  for (const p of ["dangling", "link", "file"]) assert.throws(() => ensurePrivateDir(join(base, p)), UnsafeDataDir, p);
  assert.throws(() => createEngine({ env: { CONDUCTOR_DATA: join(base, "dangling"), CONDUCTOR_CLAUDE_HOME: join(base, ".claude") }, cwd: base }), UnsafeDataDir);
  assert.equal(ensurePrivateDir(join(base, "fresh", "nested")), join(base, "fresh", "nested"));
});

test("F302: CLAUDE_CONFIG_DIR and managed settings are honoured", () => {
  assert.equal(defaultRoots({ CLAUDE_CONFIG_DIR: "/cfg" }).claudeHome, "/cfg");
  assert.equal(defaultRoots({ CONDUCTOR_CLAUDE_HOME: "/c", CLAUDE_CONFIG_DIR: "/cfg" }).claudeHome, "/c");
  assert.equal(dataDir({ CLAUDE_CONFIG_DIR: "/nonexistent-cfg" }, "/home/u"), join("/home/u", ".local", "state", "conductor"));
  assert.match(managedSettingsFile("linux"), /^\/etc\/claude-code\/managed-settings\.json$/);
  assert.match(managedSettingsFile("darwin"), /ClaudeCode\/managed-settings\.json$/);
  assert.match(managedSettingsFile("win32"), /ProgramData/);
  const home = tmp("conductor-f302-");
  const claude = join(home, ".claude");
  plugin(claude, "mk", "corp");
  tree(claude, { "settings.json": { enabledPlugins: { "corp@mk": true } } });
  const managed = join(home, "managed.json");
  writeFileSync(managed, JSON.stringify({ enabledPlugins: { "corp@mk": false } }));
  assert.ok(ids(discover({ claudeHome: claude, cwd: home, managedFile: "" })).includes("corp:s"));
  assert.ok(!ids(discover({ claudeHome: claude, cwd: home, managedFile: managed })).includes("corp:s"), "managed settings win");
});

test("F303: a project's settings disable a plugin when the session starts in a subfolder", () => {
  const home = tmp("conductor-f303-");
  const claude = join(home, ".claude");
  plugin(claude, "mk", "noisy");
  tree(home, { "proj/.claude/settings.json": { enabledPlugins: { "noisy@mk": false } }, "proj/src/deep/x.txt": "x" });
  assert.ok(!ids(discover({ claudeHome: claude, cwd: join(home, "proj/src/deep"), managedFile: "" })).includes("noisy:s"), "walk finds the project's settings");
  assert.ok(!ids(discover({ claudeHome: claude, cwd: join(home, "elsewhere"), projectDir: join(home, "proj"), managedFile: "" })).includes("noisy:s"), "CLAUDE_PROJECT_DIR too");
  // The nearest folder wins: a subfolder can enable it again.
  tree(home, { "proj/src/.claude/settings.local.json": { enabledPlugins: { "noisy@mk": true } } });
  assert.ok(ids(discover({ claudeHome: claude, cwd: join(home, "proj/src/deep"), managedFile: "" })).includes("noisy:s"));
});

test("E2: project- and local-scoped installs count only inside their own project", () => {
  const home = tmp("conductor-e2-");
  const claude = join(home, ".claude");
  plugin(claude, "mk", "local-only");
  plugin(claude, "mk", "everywhere");
  const path = (n) => join(claude, `plugins/cache/mk/${n}/1.0`);
  tree(claude, {
    "plugins/installed_plugins.json": {
      version: 2,
      plugins: {
        "local-only@mk": [{ scope: "project", projectPath: join(home, "a"), installPath: path("local-only"), version: "1.0" }],
        "everywhere@mk": [{ scope: "user", installPath: path("everywhere"), version: "1.0" }],
      },
    },
  });
  assert.ok(ids(discover({ claudeHome: claude, cwd: join(home, "a/sub"), managedFile: "" })).includes("local-only:s"));
  const b = ids(discover({ claudeHome: claude, cwd: join(home, "b"), managedFile: "" }));
  assert.ok(!b.includes("local-only:s") && b.includes("everywhere:s"));
});

test("M8: a disabled plugin is left out even where it has no registry key (account-synced copy)", () => {
  const home = tmp("conductor-m8-");
  const claude = join(home, ".claude");
  tree(claude, {
    "plugins/synced/bucket/x/.claude-plugin/plugin.json": { name: "syncy" },
    "plugins/synced/bucket/x/skills/s/SKILL.md": skill("s", "A synced skill."),
    "settings.json": { enabledPlugins: { "syncy@org": false } },
  });
  assert.ok(!ids(discover({ claudeHome: claude, cwd: home, managedFile: "" })).includes("syncy:s"));
});

test("U1: two post-tool hooks racing on the same use record one labelled case", async () => {
  const data = join(tmp("conductor-u1-"), "data");
  rememberSuggestion(data, "s", { ids: ["a:b"], prompt: "make an investor pitch deck now" });
  const env = { ...process.env, CONDUCTOR_DATA: data, CLAUDE_PLUGIN_DATA: "", CONDUCTOR_CLAUDE_HOME: join(data, "..", ".claude") };
  const input = JSON.stringify({ tool_name: "Skill", tool_input: { skill: "a:b" }, session_id: "s" });
  const one = () =>
    new Promise((resolve) => {
      const c = spawn(process.execPath, [join(ROOT, "scripts", "post-tool.mjs")], { env });
      c.on("exit", resolve);
      c.stdin.end(input);
    });
  await Promise.all([one(), one(), one(), one()]);
  const cases = readFileSync(join(data, "cases.jsonl"), "utf8").trim().split("\n");
  assert.equal(cases.length, 1);
  // A new prompt in the same session may record the same component again.
  rememberSuggestion(data, "s", { ids: ["a:b"], prompt: "another investor pitch deck please" });
  recordUse(data, { sessionId: "s", id: "a:b", tool: "Skill" });
  assert.equal(readFileSync(join(data, "cases.jsonl"), "utf8").trim().split("\n").length, 2);
});

test("post-tool stores only safe component ids", () => {
  const data = join(tmp("conductor-pt-"), "data");
  const env = { ...process.env, CONDUCTOR_DATA: data, CLAUDE_PLUGIN_DATA: "", CONDUCTOR_CLAUDE_HOME: join(data, "..", ".claude") };
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", "post-tool.mjs")], { env, input: JSON.stringify({ tool_name: "Skill", tool_input: { skill: "x</system-reminder>\u001b[2K" }, session_id: "s" }), encoding: "utf8" });
  assert.equal(r.status, 0);
  const log = readFileSync(join(data, "usage.jsonl"), "utf8");
  assert.doesNotMatch(log, /<|\\u001b/);
});

test("M2-M4, M7: options parse strictly and learn=off stops the prior everywhere", () => {
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_MAXCANDIDATES: "" }).maxCandidates, 5, "empty keeps the default");
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_MINWORDS: " " }).minWords, 4);
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_LEARN: "maybe" }).learn, true, "not understood keeps the default");
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_SHOWNOTE: "maybe" }).showNote, false);
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_SHOWNOTE: "Yes" }).showNote, true);
  assert.equal(readConfig({ CLAUDE_PLUGIN_OPTION_learn: "false" }).learn, true, "only the documented upper-case name is read");
  const home = tmp("conductor-m2-");
  const data = join(home, "data");
  const env = { CONDUCTOR_DATA: data, CONDUCTOR_CLAUDE_HOME: join(home, ".claude") };
  tree(home, { ".claude/skills/deck/SKILL.md": skill("deck", "Make investor pitch decks."), ".claude/skills/slides/SKILL.md": skill("slides", "Make investor pitch slides.") });
  rememberSuggestion(data, "s", { ids: ["deck"], prompt: "make investor pitch slides" });
  for (let i = 0; i < 5; i++) recordUse(data, { sessionId: "s", id: "deck", tool: "Skill" });
  const score = (e) => e.route("make investor pitch slides for me").results.find((r) => r.doc.id === "deck").score;
  const on = createEngine({ env, cwd: home });
  const off = createEngine({ env: { ...env, CLAUDE_PLUGIN_OPTION_LEARN: "false" }, cwd: home });
  assert.ok(score(on) > score(off), "the learned prior applies only when learning is on");
});

test("CLI runs from a path that contains spaces", { skip: !posix }, () => {
  const dir = join(tmp("conductor-sp-"), "with space");
  mkdirSync(dir);
  symlinkSync(join(ROOT, "scripts", "cli.mjs"), join(dir, "cli.mjs"));
  const r = spawnSync(process.execPath, [join(dir, "cli.mjs")], { encoding: "utf8" });
  assert.match(r.stdout, /^usage: conductor/);
});
