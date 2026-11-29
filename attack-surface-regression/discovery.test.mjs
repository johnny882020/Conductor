// Discovery and the index: what a default install finds, and what it leaves out.

import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { discover, scanPlugin } from "../scripts/lib/discover.mjs";
import { loadIndex } from "../scripts/lib/index.mjs";
import { ABSENT_IDS, BUILTINS, EXPECTED_IDS, ROOT, fixture, tree } from "./fixture.mjs";

test("discovery finds plugin, user, account-synced, project and built-in components", () => {
  const fx = fixture();
  const { entries, counts, plugins } = discover({ claudeHome: fx.claude, cwd: fx.project, builtinsFile: BUILTINS });
  const ids = entries.map((e) => e.id);
  for (const id of EXPECTED_IDS) assert.ok(ids.includes(id), `found: ${id}`);
  for (const id of ABSENT_IDS) assert.ok(!ids.includes(id), `left out: ${id}`);
  assert.deepEqual(plugins, ["bugfix", "deckmaker"]);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
  const by = (id) => entries.find((e) => e.id === id);
  assert.deepEqual(by("deckmaker:pitch-deck").aliases, ["deckmaker:make-pitch-deck"]);
  assert.deepEqual(by("deckmaker:pitch-deck").triggers, ["pitch deck", "investor deck"]);
  assert.deepEqual(by("deckmaker:pitch-deck").keywords, ["slides"]);
  assert.equal(by("deckmaker:export").kind, "command");
  assert.equal(by("deckmaker:export").argHint, "<file>");
  assert.equal(by("deckmaker:deck-reviewer").kind, "agent");
  assert.equal(by("deckmaker:batch").kind, "workflow");
  assert.equal(by("deckmaker:batch").description, "Make many decks at once");
  assert.equal(by("mcp__plugin_deckmaker_deck-api").kind, "mcp");
  assert.equal(by("bugfix:debug").modelInvocable, false);
  assert.deepEqual(by("my-notes").aliases, ["notes-helper"]);
  assert.equal(by("anthropic-skills:docs").description, "Editable documents from the manifest");
  assert.equal(by("release").plugin, "project");
  assert.equal(by("team-helper").plugin, "project", "a parent folder's .claude, owned by this user");
  assert.equal(by("Explore").plugin, "built-in");
  assert.equal(counts.plugins, 2);
  assert.equal(counts["user components"], 2);
  assert.equal(counts["account skills"], 1);
  assert.equal(counts["project components"], 2);
  assert.ok(counts["built-ins"] > 10);
});

test("discovery from a subfolder of the project still reads the project's and its parent's .claude folders", () => {
  const fx = fixture();
  const sub = join(fx.project, "src", "deep");
  tree(sub, { "file.txt": "x\n" });
  const ids = discover({ claudeHome: fx.claude, cwd: sub }).entries.map((e) => e.id);
  assert.ok(ids.includes("release"));
  assert.ok(ids.includes("team-helper"));
});

test("discovery stops at the home folder and reads nothing of it as a project", () => {
  const fx = fixture();
  tree(fx.home, { ".claude/commands/home-command.md": "---\ndescription: A user command.\n---\n" });
  const fromHome = discover({ claudeHome: fx.claude, cwd: fx.home });
  assert.equal(fromHome.counts["project components"] ?? 0, 0);
  assert.ok(fromHome.entries.some((e) => e.id === "home-command" && e.plugin === "user"));
});

test("without an installed-plugins registry, every plugin under plugins/ but marketplace clones is found", () => {
  const fx = fixture();
  rmSync(join(fx.claude, "plugins", "installed_plugins.json"));
  const ids = discover({ claudeHome: fx.claude, cwd: fx.project }).entries.map((e) => e.id);
  assert.ok(ids.includes("deckmaker:pitch-deck"));
  assert.ok(ids.includes("bugfix:trace"));
  assert.ok(!ids.includes("off:b"), "disabled in settings");
  assert.ok(!ids.includes("x:run"), "marketplace clone");
});

test("a project's settings can disable a plugin", () => {
  const fx = fixture();
  tree(fx.project, { ".claude/settings.local.json": { enabledPlugins: { "deckmaker@mk": false } } });
  const ids = discover({ claudeHome: fx.claude, cwd: fx.project }).entries.map((e) => e.id);
  assert.ok(!ids.some((i) => i.startsWith("deckmaker:")));
  assert.ok(ids.includes("bugfix:debug"));
});

test("each project gets its own index cache, and one project's components stay out of another's", () => {
  const fx = fixture();
  const other = join(fx.home, "elsewhere");
  tree(other, { "README.md": "other\n" });
  const env = { CONDUCTOR_DATA: fx.data };
  const a = loadIndex({ roots: { claudeHome: fx.claude, cwd: fx.project, builtinsFile: BUILTINS }, env, mode: "fresh" });
  const b = loadIndex({ roots: { claudeHome: fx.claude, cwd: other, builtinsFile: BUILTINS }, env, mode: "fresh" });
  assert.notEqual(a.file, b.file);
  assert.ok(a.index.docs.some((d) => d.id === "release"));
  assert.ok(!b.index.docs.some((d) => d.id === "release"));
  assert.ok(b.index.docs.some((d) => d.id === "deckmaker:pitch-deck"));
  assert.equal(loadIndex({ roots: { claudeHome: fx.claude, cwd: fx.project, builtinsFile: BUILTINS }, env, mode: "fast" }).rebuilt, false, "the cache is reused");
});

test("Conductor's own plugin: its skills, agents and workflow as a default install lists them", () => {
  const { plugin, entries } = scanPlugin(ROOT);
  assert.equal(plugin, "conductor");
  const find = (id, kind) => entries.find((e) => e.id === id && e.kind === kind);
  assert.equal(find("conductor:conduct", "skill").modelInvocable, true);
  assert.equal(find("conductor:improve", "skill").modelInvocable, true);
  assert.equal(find("conductor:explain", "skill").modelInvocable, false, "user-only");
  assert.equal(find("conductor:dashboard", "skill").modelInvocable, false, "user-only");
  assert.ok(find("conductor:conductor", "agent"));
  assert.ok(find("conductor:verifier", "agent"));
  assert.match(find("conductor:conduct", "workflow").description, /^Conductor ultra/);
});
