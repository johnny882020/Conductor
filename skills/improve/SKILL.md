---
name: improve
description: Make Conductor route better - review its misses and benchmark failures, propose synonym groups, trigger phrases and new test cases, apply the ones the user approves, and re-tune with the no-regression ratchet. Use when the user asks to improve, train or tune Conductor, or after Conductor suggested the wrong skill.
argument-hint: "[optional focus, e.g. 'design skills']"
---

# Improve Conductor

Conductor improves itself in loops; this skill is the loop with you in it. You propose, the
engine checks, the user approves. Focus: $ARGUMENTS

1. **Look.** Run `node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" report --json`. It lists seed and
   learned-case misses (prompt, what was wanted, what was routed), the tuning history and usage.
2. **Diagnose** each miss in one line. Usual causes: the user's words differ from the component's
   description (a synonym is missing), the component's description lacks a "use when" phrase, or
   a broad component outranks a specific one.
3. **Propose** to the user, as a short list:
   - synonym groups, e.g. `deck, slides, keynote`;
   - new labelled cases, e.g. `"make an exit deck" -> anthropic-skills:exitdeck`;
   - for components with weak descriptions: the plugin and a suggested "use when" sentence
     (their authors can adopt it; Conductor does not edit other plugins).
4. **Apply only what the user approves:**
   - `node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" synonyms add word1,word2,word3`
   - `node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" cases add "<prompt>" <component-id>`
5. **Re-tune:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" tune`. It accepts new ranking
   parameters only if training cases improve and neither the held-out seed cases nor any
   skip/low check get worse. Report before and after. `... cli.mjs rollback` undoes the last tune.
6. **Upstream (optional):** if a fix would help every Conductor user (a seed case, a synonym, a
   built-in description), offer to open a pull request to the Conductor repository. That is an
   outside effect: do it only after the user says yes.

Everything here stays on this machine unless the user approves the pull request.
