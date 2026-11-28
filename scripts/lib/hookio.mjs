// Hook input/output helpers. Hooks must never break a session: on any error they print nothing
// and exit 0, so Claude Code carries on as if Conductor were not installed.

import { readFileSync } from "node:fs";

export function readHookInput() {
  try {
    const raw = readFileSync(0, "utf8");
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export function emit(obj) {
  process.stdout.write(JSON.stringify(obj));
}

/** Runs fn and swallows every failure (optionally logging it to stderr when CONDUCTOR_DEBUG is set). */
export async function safely(fn) {
  try {
    await fn();
  } catch (e) {
    if (process.env.CONDUCTOR_DEBUG) process.stderr.write(`conductor: ${e?.stack ?? e}\n`);
  }
  process.exitCode = 0;
}
