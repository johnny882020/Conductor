import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compareVersions, discover, findPluginRoots, fingerprint, loadBuiltins } from "../scripts/lib/discover.mjs";
import { buildIndex, dataDir, indexExists, loadIndex } from "../scripts/lib/index.mjs";
import { fakeClaudeHome, tmp, tree } from "./helpers.mjs";

function setup() {
  const { home, claude } = fakeClaudeHome();
  // Make the old plugin copy clearly older.
  const old = join(claude, "plugins/cache/mk/deckmaker/1.0.0/.claude-plugin/plugin.json");
  utimesSync(old, new Date(2020, 0, 1), new Date(2020, 0, 1));
  const project = tree(join(home, "work", "proj"), { ".claude/skills/release/SKILL.md": "---\nname: release\ndescription: Cut a release of this project.\n---\n" });
  return { home, claude, project };
}

test("discover: plugins, newest copy wins, names, aliases, kinds, user, synced, project, built-ins", () => {
  const { claude, project } = setup();
  const builtinsFile = join(fileURLToPath(new URL("..", import.meta.url)), "data", "builtins.json");
  const { entries, counts, plugins } = discover({ claudeHome: claude, cwd: project, builtinsFile });
  const ids = entries.map((e) => e.id);
  assert.deepEqual(plugins, ["bugfix", "deckmaker"]);
  assert.ok(ids.includes("deckmaker:pitch-deck"));
  assert.ok(!ids.includes("deckmaker:old"), "older plugin copy ignored");
  assert.ok(!ids.some((i) => i.includes("nested")), "nested reference skills are not listed");
  assert.ok(!ids.some((i) => i.includes("trashed")));
  const deck = entries.find((e) => e.id === "deckmaker:pitch-deck");
  assert.deepEqual(deck.aliases, ["deckmaker:make-pitch-deck"]);
  assert.deepEqual(deck.triggers, ["pitch deck", "investor deck"]);
  assert.deepEqual(deck.keywords, ["slides"]);
  assert.equal(entries.find((e) => e.id === "deckmaker:export").argHint, "<file>");
  assert.equal(entries.find((e) => e.id === "deckmaker:deck-reviewer").kind, "agent");
  assert.equal(entries.find((e) => e.id === "deckmaker:batch").description, "Make many decks at once");
  assert.equal(entries.find((e) => e.id === "mcp__plugin_deckmaker_deck-api").kind, "mcp");
  assert.equal(entries.find((e) => e.id === "bugfix:debug").modelInvocable, false);
  assert.ok(ids.includes("bugfix:trace"), "plugin.json skills paths add to skills/");
  assert.ok(ids.includes("my-notes"));
  assert.deepEqual(entries.find((e) => e.id === "my-notes").aliases, ["notes-helper"]);
  assert.ok(ids.includes("my-helper"));
  assert.equal(entries.find((e) => e.id === "anthropic-skills:docs").description, "Editable documents from the manifest");
  assert.ok(ids.includes("release"));
  assert.ok(ids.includes("Explore") && ids.includes("code-review"));
  assert.equal(counts.plugins, 2);
  assert.ok(counts["built-ins"] > 10);
  assert.equal(new Set(ids).size, ids.length);
});

test("discover: missing folders and bad files are harmless", () => {
  const empty = tmp();
  assert.deepEqual(discover({ claudeHome: join(empty, ".claude"), cwd: empty }).entries, []);
  assert.deepEqual(findPluginRoots(join(empty, "nope")), []);
  assert.deepEqual(loadBuiltins(join(empty, "missing.json")), []);
  const bad = tree(tmp(), { ".claude/plugins/p/.claude-plugin/plugin.json": "{not json", ".claude/plugins/p/skills/s/SKILL.md": "---\ndescription: ok\n---\n" });
  const r = discover({ claudeHome: join(bad, ".claude"), cwd: bad });
  assert.equal(r.entries[0].id, "p:s", "falls back to the folder name");
});

test("index: fields, df, phrases; cache fast/fresh and fingerprint", () => {
  const { claude, project } = setup();
  const data = tmp("conductor-data-");
  const env = { CONDUCTOR_DATA: data };
  const roots = { claudeHome: claude, cwd: project };
  assert.equal(indexExists(env, project), false);
  const first = loadIndex({ roots, env, mode: "fast" });
  assert.equal(first.rebuilt, true);
  assert.equal(indexExists(env, project), true);
  assert.equal(dataDir(env), data);
  const doc = first.index.docs.find((d) => d.id === "deckmaker:pitch-deck");
  assert.ok(doc.f.name.includes("pitch"));
  assert.ok(doc.phrases.includes(" pitch deck "));
  assert.ok(first.index.df.deck >= 1);
  assert.equal(loadIndex({ roots, env, mode: "fast" }).rebuilt, false, "fast uses the cache");
  assert.equal(loadIndex({ roots, env, mode: "fresh" }).rebuilt, false, "fresh: same fingerprint");
  tree(claude, { "skills/new-one/SKILL.md": "---\ndescription: Brand new skill\n---\n" });
  assert.equal(loadIndex({ roots, env, mode: "fresh" }).rebuilt, true, "fresh: changed fingerprint rebuilds");
  assert.equal(loadIndex({ roots, env, mode: "fast", maxAgeMs: -1 }).rebuilt, false, "stale cache, same fingerprint");
  assert.notEqual(fingerprint([{ id: "a" }]), fingerprint([{ id: "b" }]));
  assert.equal(buildIndex([]).n, 0);
  // No shared temp folder: per-user state folder, or Claude Code's own folder for the plugin.
  assert.equal(dataDir({}, "/home/u"), join("/home/u", ".local", "state", "conductor"));
  assert.equal(dataDir({ XDG_STATE_HOME: "/x" }, "/home/u"), join("/x", "conductor"));
  assert.ok(!dataDir({}).startsWith("/tmp"));
});

test("compareVersions", () => {
  assert.equal(compareVersions("2.10.0", "2.9.1"), 1);
  assert.equal(compareVersions("1.0", "1.0.0"), 0);
  assert.equal(compareVersions("1.0.0-beta", "1.0.0-alpha"), 1);
  assert.equal(compareVersions("1.2", "1.3"), -1);
});
