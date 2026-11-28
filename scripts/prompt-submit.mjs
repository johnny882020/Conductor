#!/usr/bin/env node
// UserPromptSubmit: rank installed components for this prompt and add the routing note.
// Never blocks the prompt, never changes it, never touches permissions.

import { readConfig } from "./lib/config.mjs";
import { createEngine } from "./lib/engine.mjs";
import { emit, readHookInput, safely } from "./lib/hookio.mjs";
import { rememberSuggestion } from "./lib/usage.mjs";

await safely(async () => {
  const input = readHookInput();
  const prompt = String(input.prompt ?? "");
  if (!prompt.trim()) return;
  const cfg = readConfig();
  const engine = createEngine({ cwd: input.cwd, learn: cfg.learn });
  const r = engine.route(prompt, { maxCandidates: cfg.maxCandidates, minWords: cfg.minWords });
  if (r.skip) return;
  if (cfg.learn) {
    try {
      rememberSuggestion(engine.dir, input.session_id, { ids: r.results.map((x) => x.doc.id), prompt: r.text });
    } catch {
      /* learning is best effort */
    }
  }
  const out = { hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: r.brief } };
  if (cfg.showNote) {
    const top = r.results.slice(0, 3).map((x) => x.doc.id).join(", ");
    out.systemMessage = `Conductor: ${r.shape.kind} task; suggested ${top || "nothing strong"} (${r.conf.level} confidence).`;
  }
  emit(out);
});
