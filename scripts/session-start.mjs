#!/usr/bin/env node
// SessionStart: refresh the component index (rebuilt only when something changed), start a
// background self-tune when enough new cases have been learned, and add a short factual note.

import { sessionNote } from "./lib/brief.mjs";
import { readConfig } from "./lib/config.mjs";
import { createEngine, tuneDue, tuneInBackground } from "./lib/engine.mjs";
import { emit, readHookInput, safely } from "./lib/hookio.mjs";

await safely(async () => {
  const input = readHookInput();
  const cfg = readConfig();
  const engine = createEngine({ cwd: input.cwd, mode: "fresh", learn: cfg.learn });
  if (cfg.learn && tuneDue(engine)) tuneInBackground();
  emit({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: sessionNote(engine.index.n) } });
});
