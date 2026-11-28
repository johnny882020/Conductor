---
name: explain
description: Explain Conductor's routing - why it suggested what it did for a prompt, what it has learned, how well it is routing, and how to tune or reset it. Use when the user asks why a skill was (or was not) suggested, how Conductor works, or for its stats.
argument-hint: "[prompt to explain]"
---

# Explain Conductor

Run these with the Bash tool and summarise the result for the user in plain words:

- Why a prompt routes the way it does:
  `node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" route --json "$ARGUMENTS"`
  Explain the task shape, the top candidates, the matched words, and the confidence.
- What was found and how fast: `node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" doctor`
- How often Claude used what Conductor suggested: `node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" stats`
- Routing quality on the seed and learned cases: `node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" bench`

Mention that `/conductor:improve` makes it better, `conductor ui` opens the dashboard, and the
`learn` option turns learning off. Conductor never changes permissions.
