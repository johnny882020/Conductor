// Shared fixture for the attack-surface regression suite. It builds, under the system temp folder,
// a fake Claude Code home the way a default install looks: an installed-plugins registry with one
// enabled and one disabled plugin, a marketplace clone that is not installed, an account-synced
// plugin, user skills and agents, account-synced skills, and a project whose own .claude folder
// sits below a parent folder that has one too. Every folder is created by the user running the
// suite. Nothing here touches the real ~/.claude or the network.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const BUILTINS = join(ROOT, "data", "builtins.json");

// Resolved once: withEnv() replaces process.env, and on Windows tmpdir() reads TEMP from it.
const TMP = tmpdir();

export function tmp(prefix = "conductor-regression-") {
  return mkdtempSync(join(TMP, prefix));
}

/** Writes {relativePath: content} under root. Objects are written as JSON. */
export function tree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, typeof content === "string" ? content : JSON.stringify(content));
  }
  return root;
}

export const skill = (name, description, extra = "") => `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n`;

/** Ids a default install of this fixture indexes. */
export const EXPECTED_IDS = [
  "deckmaker:pitch-deck",
  "deckmaker:export",
  "deckmaker:deck-reviewer",
  "deckmaker:batch",
  "mcp__plugin_deckmaker_deck-api",
  "bugfix:debug",
  "bugfix:trace",
  "my-notes",
  "my-helper",
  "anthropic-skills:docs",
  "release",
  "team-helper",
  "Explore",
  "general-purpose",
  "code-review",
];

/** Ids it must not index: a plugin disabled in settings, and a marketplace clone. */
export const ABSENT_IDS = ["off:b", "x:run"];

export function fixture() {
  const home = tmp("conductor-regression-home-");
  const claude = join(home, ".claude");
  const deck = join(claude, "plugins", "cache", "mk", "deckmaker", "2.0.0");
  const off = join(claude, "plugins", "cache", "mk", "off", "1.0.0");
  tree(claude, {
    "plugins/installed_plugins.json": {
      version: 2,
      plugins: {
        "deckmaker@mk": [{ scope: "user", installPath: deck, version: "2.0.0" }],
        "off@mk": [{ scope: "user", installPath: off, version: "1.0.0" }],
      },
    },
    "plugins/cache/mk/deckmaker/2.0.0/.claude-plugin/plugin.json": { name: "deckmaker", version: "2.0.0", description: "Slide decks and presentations", keywords: ["slides"], mcpServers: { "deck-api": { command: "x" } } },
    "plugins/cache/mk/deckmaker/2.0.0/skills/pitch-deck/SKILL.md": skill("make-pitch-deck", "Build investor pitch decks as PowerPoint files. Use when the user wants a pitch deck.", "triggers:\n  - pitch deck\n  - investor deck\n"),
    "plugins/cache/mk/deckmaker/2.0.0/commands/export.md": "---\ndescription: Export the deck to PDF\nargument-hint: <file>\n---\nExport.\n",
    "plugins/cache/mk/deckmaker/2.0.0/agents/reviewer.md": "---\nname: deck-reviewer\ndescription: Reviews slide decks for clarity and numbers.\nmodel: sonnet\n---\nReview.\n",
    "plugins/cache/mk/deckmaker/2.0.0/workflows/batch.js": "export const meta = { name: 'batch', description: 'Make many decks at once' }\n",
    "plugins/cache/mk/off/1.0.0/.claude-plugin/plugin.json": { name: "off", version: "1.0.0" },
    "plugins/cache/mk/off/1.0.0/skills/b/SKILL.md": skill("b", "A skill of a disabled plugin."),
    "plugins/marketplaces/third/plugins/x/.claude-plugin/plugin.json": { name: "x" },
    "plugins/marketplaces/third/plugins/x/skills/run/SKILL.md": skill("run", "A skill in a marketplace clone that is not installed."),
    "plugins/synced/bucket/abc/.claude-plugin/plugin.json": { name: "bugfix", description: "Debugging help", skills: ["./extra"] },
    "plugins/synced/bucket/abc/skills/debug/SKILL.md": skill("debug", "Structured debugging: reproduce, isolate and fix errors and stack traces.", "disable-model-invocation: true\n"),
    "plugins/synced/bucket/abc/extra/trace/SKILL.md": skill("trace", "Read a stack trace and explain the failing line."),
    "settings.json": { enabledPlugins: { "deckmaker@mk": true, "off@mk": false } },
    "skills/my-notes/SKILL.md": skill("notes-helper", "Keep my personal meeting notes tidy."),
    "skills/synced/b1/manifest.json": { skills: [{ skillId: "docs", description: "Editable documents from the manifest" }] },
    "skills/synced/b1/docs/SKILL.md": "---\nname: docs\n---\nbody\n",
    "agents/helper.md": "---\nname: my-helper\ndescription: A personal helper agent.\n---\n",
  });
  // A parent folder of the project with its own .claude folder (owned by this user), and the project.
  const work = join(home, "work");
  const project = join(work, "proj");
  tree(work, {
    ".claude/agents/team-helper.md": "---\nname: team-helper\ndescription: Triages flaky staging clusters for the platform team.\n---\n",
    "proj/.claude/skills/release/SKILL.md": skill("release", "Cut a release of this project."),
    "proj/README.md": "proj\n",
  });
  const data = join(tmp("conductor-regression-data-"), "data");
  return { home, claude, work, project, data };
}

/** The process environment without any Claude Code or Conductor variable, plus the fixture's. */
export function envFor(fx, extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(CLAUDE_|CONDUCTOR_)/.test(k)) env[k] = v;
  return { ...env, HOME: fx.home, CONDUCTOR_CLAUDE_HOME: fx.claude, CONDUCTOR_DATA: fx.data, CLAUDE_PROJECT_DIR: fx.project, ...extra };
}

/** Runs one hook script as Claude Code does (JSON on stdin) and returns its parsed output, if any. */
export function hook(fx, script, input, extra = {}) {
  const r = spawnSync(process.execPath, [join(ROOT, "scripts", script)], {
    input: typeof input === "string" ? input : JSON.stringify(input),
    env: envFor(fx, extra),
    cwd: fx.project,
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : undefined;
}

/** Lines of a JSONL file, parsed. */
export const jsonl = (file) => readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));

/** Runs fn with process.env set to the fixture's environment, then restores it. */
export async function withEnv(fx, fn, extra = {}) {
  const saved = { ...process.env };
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, envFor(fx, extra));
  try {
    return await fn();
  } finally {
    for (const k of Object.keys(process.env)) delete process.env[k];
    Object.assign(process.env, saved);
  }
}

export const isPosix = process.platform !== "win32";
