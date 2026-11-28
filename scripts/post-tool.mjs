#!/usr/bin/env node
// PostToolUse (Skill | Agent | Workflow): record which component Claude started, so Conductor
// learns from use (prior, labelled cases for the tuner, synonyms).

import { readConfig } from "./lib/config.mjs";
import { readHookInput, safely } from "./lib/hookio.mjs";
import { createEngine } from "./lib/engine.mjs";
import { componentOf, recordUse } from "./lib/usage.mjs";

await safely(async () => {
  if (!readConfig().learn) return;
  const input = readHookInput();
  const raw = componentOf(input.tool_name, input.tool_input);
  if (!raw) return;
  const id = String(raw).replace(/^\//, "");
  let nameStems = [];
  try {
    const { index } = createEngine({ cwd: input.cwd, learn: false });
    const doc = index.docs.find((d) => d.id === id || d.aliases.includes(id));
    nameStems = doc?.f?.name ?? [];
  } catch {
    /* no index yet */
  }
  recordUse(createEngine({ cwd: input.cwd, learn: false }).dir, { sessionId: input.session_id, id, tool: input.tool_name, nameStems });
});
