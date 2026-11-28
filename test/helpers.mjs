import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export function tmp(prefix = "conductor-") {
  return mkdtempSync(join(tmpdir(), prefix));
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

/** A small fake ~/.claude with two plugins (one in two versions), user and synced skills. */
export function fakeClaudeHome() {
  const home = tmp("conductor-home-");
  const claude = join(home, ".claude");
  tree(claude, {
    "plugins/cache/mk/deckmaker/1.0.0/.claude-plugin/plugin.json": { name: "deckmaker", version: "1.0.0", description: "Old" },
    "plugins/cache/mk/deckmaker/1.0.0/skills/old/SKILL.md": skill("old", "An old skill that should be ignored."),
  });
  // A newer copy of the same plugin, written later so its mtime is newer.
  tree(claude, {
    "plugins/cache/mk/deckmaker/2.0.0/.claude-plugin/plugin.json": { name: "deckmaker", version: "2.0.0", description: "Slide decks and presentations", keywords: ["slides"], mcpServers: { "deck-api": { command: "x" } } },
    "plugins/cache/mk/deckmaker/2.0.0/skills/pitch-deck/SKILL.md": skill("make-pitch-deck", "Build investor pitch decks as PowerPoint files. Use when the user wants a pitch deck.", "triggers:\n  - pitch deck\n  - investor deck\n"),
    "plugins/cache/mk/deckmaker/2.0.0/skills/pitch-deck/resources/nested/SKILL.md": skill("nested", "A nested reference skill that is not separately listed."),
    "plugins/cache/mk/deckmaker/2.0.0/commands/export.md": "---\ndescription: Export the deck to PDF\nargument-hint: <file>\n---\nExport.\n",
    "plugins/cache/mk/deckmaker/2.0.0/agents/reviewer.md": "---\nname: deck-reviewer\ndescription: Reviews slide decks for clarity and numbers.\nmodel: sonnet\n---\nReview.\n",
    "plugins/cache/mk/deckmaker/2.0.0/workflows/batch.js": "export const meta = { name: 'batch', description: 'Make many decks at once' }\n",
    "plugins/synced/bucket/abc/.claude-plugin/plugin.json": { name: "bugfix", description: "Debugging help", skills: ["./extra"] },
    "plugins/synced/bucket/abc/skills/debug/SKILL.md": skill("debug", "Structured debugging: reproduce, isolate and fix errors and stack traces.", "disable-model-invocation: true\n"),
    "plugins/synced/bucket/abc/extra/trace/SKILL.md": skill("trace", "Read a stack trace and explain the failing line."),
    "plugins/.trash/old/.claude-plugin/plugin.json": { name: "trashed" },
    "skills/my-notes/SKILL.md": skill("notes-helper", "Keep my personal meeting notes tidy."),
    "skills/synced/b1/manifest.json": { skills: [{ skillId: "docs", description: "Editable documents from the manifest" }] },
    "skills/synced/b1/docs/SKILL.md": "---\nname: docs\n---\nbody\n",
    "agents/helper.md": "---\nname: my-helper\ndescription: A personal helper agent.\n---\n",
  });
  return { home, claude };
}
