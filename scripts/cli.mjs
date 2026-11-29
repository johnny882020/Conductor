#!/usr/bin/env node
// conductor CLI
//   index                          rebuild the component index if anything changed
//   route "<prompt>" [--deep] [--json]   show what Conductor would suggest
//   doctor                         what was found, where, and how fast
//   stats                          how often Claude used what Conductor suggested
//   bench                          score routing on the seed cases (and learned cases)
//   tune [--quiet]                 self-tune ranking with the no-regression ratchet
//   rollback                       undo the last accepted tune
//   report [--json]                misses and tuning history, for /conductor:improve
//   synonyms add a,b,c             add an approved synonym group (local)
//   cases add "<prompt>" <id>      add a labelled case (local)
//   ui [--port N] [--no-open]      open the Conductor dashboard (--no-open: print the address only)
//   export-catalog <file>          names and descriptions only, for the offline benchmark

import { realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { defaultRoots, discover } from "./lib/discover.mjs";
import { readConfig } from "./lib/config.mjs";
import { BUILTINS, createEngine, synonymsFor } from "./lib/engine.mjs";
import { evaluate } from "./lib/evaluate.mjs";
import { tokens } from "./lib/text.mjs";
import { loadParams, rollback, tuneAndSave } from "./lib/tune.mjs";
import { addLocalSynonyms, usageStats } from "./lib/usage.mjs";
import { clean, cleanDeep, safeId } from "./lib/safe.mjs";
import { appendPrivate, ensurePrivateDir, UnsafeDataDir } from "./lib/store.mjs";

// Everything the CLI prints may hold names from plugins or project folders, and skills have Claude
// read it: JSON goes through cleanDeep, ids in text through clean (no tags, escapes or line breaks).
const json = (v) => JSON.stringify(cleanDeep(v), null, 2);

const pct = (x) => `${(x * 100).toFixed(1)}%`;
const line = (m) => `top-1 ${pct(m.recall1)} · top-3 ${pct(m.recall3)} · top-5 ${pct(m.recall5)} · MRR ${m.mrr.toFixed(3)} · ${m.cases} cases`;

export async function main(argv, out = (s) => process.stdout.write(`${s}\n`)) {
  const [cmd, ...rest] = argv;
  const flags = new Set(rest.filter((a) => a.startsWith("--")));
  const args = rest.filter((a) => !a.startsWith("--"));
  const quiet = flags.has("--quiet");
  switch (cmd) {
    case "index": {
      const e = createEngine({ mode: "fresh" });
      out(`${e.rebuilt ? "Rebuilt" : "Up to date"}: ${e.index.n} components.`);
      return 0;
    }
    case "route": {
      const text = args.join(" ");
      if (!text) return usage(out);
      const e = createEngine();
      const r = e.route(flags.has("--deep") ? `/conductor:conduct ${text}` : text);
      if (flags.has("--json")) out(json(r.skip ? r : { shape: r.shape, confidence: r.conf, parts: r.parts?.map((p) => ({ text: p.text, candidates: p.results.map((x) => x.doc.id) })), candidates: r.results.map((x) => ({ id: x.doc.id, kind: x.doc.kind, score: Number(x.score.toFixed(2)), matched: x.matched })) }));
      else out(r.skip ? `Skipped (${r.skip}).` : r.brief);
      return 0;
    }
    case "doctor": {
      const t = performance.now();
      const found = discover({ ...defaultRoots(), builtinsFile: BUILTINS });
      const ms = performance.now() - t;
      const kinds = {};
      for (const x of found.entries) kinds[x.kind] = (kinds[x.kind] ?? 0) + 1;
      const e = createEngine();
      out(clean(`Conductor ${process.env.CLAUDE_PLUGIN_ROOT ? "(running as a plugin)" : "(standalone)"}; data folder ${e.dir}`));
      out(`Found ${found.entries.length} components in ${ms.toFixed(0)} ms from ${found.plugins.length} plugins.`);
      for (const [k, v] of Object.entries(found.counts)) out(`  ${clean(k)}: ${v}`);
      out(`  by kind: ${Object.entries(kinds).map(([k, v]) => `${k} ${v}`).join(", ")}`);
      out(`  ranking params: ${e.paramsState.current ? `tuned (${e.paramsState.lastTune?.at ?? "?"})` : "defaults"}`);
      const noDesc = found.entries.filter((x) => !x.description).map((x) => clean(x.id));
      if (noDesc.length) out(`  without a description (hard to route): ${noDesc.slice(0, 10).join(", ")}${noDesc.length > 10 ? ` and ${noDesc.length - 10} more` : ""}`);
      return 0;
    }
    case "stats": {
      const s = usageStats(createEngine({ learn: false }).dir);
      out(`Components started: ${s.total}; suggested by Conductor: ${s.suggested} (${(s.hitRate * 100).toFixed(0)}%); top suggestion used: ${s.top1}.`);
      for (const [id, n] of s.most) out(`  ${n}  ${clean(id)}`);
      return 0;
    }
    case "bench": {
      const e = createEngine({ learn: false });
      const seed = evaluate(e.index, e.seedCases(), { params: e.params, synonyms: e.synonyms });
      out(`Seed cases:    ${line(seed)}${seed.unlabeled ? ` (${seed.unlabeled} not installed here)` : ""}`);
      const learned = e.learnedCases();
      if (learned.length) out(`Learned cases: ${line(evaluate(e.index, learned, { params: e.params, synonyms: e.synonyms }))}`);
      return 0;
    }
    case "tune": {
      const e = createEngine({ learn: false });
      const res = tuneAndSave(e.dir, { index: e.index, seedCases: e.seedCases(), learnedCases: e.learnedCases(), synonymsFor: (p) => synonymsFor(e.dir, p, { learn: readConfig().learn }) });
      if (!quiet) {
        out(`Tuned in ${res.ms} ms over ${res.evaluations} evaluations: ${res.accepted ? "accepted" : "kept the current parameters (no safe improvement)"}.`);
        out(`  before: ${line(res.before.seed)} | held-out top-1 ${pct(res.before.holdout.recall1)}, top-3 ${pct(res.before.holdout.recall3)}`);
        out(`  after:  ${line(res.after.seed)} | held-out top-1 ${pct(res.after.holdout.recall1)}, top-3 ${pct(res.after.holdout.recall3)}`);
        if (res.after.learned) out(`  learned cases: top-3 ${pct(res.before.learned.recall3)} -> ${pct(res.after.learned.recall3)} (${res.after.learned.cases})`);
      }
      return 0;
    }
    case "rollback": {
      const r = rollback(createEngine({ learn: false }).dir);
      out(r.rolledBack ? `Rolled back to ${r.to}.` : "Nothing to roll back.");
      return 0;
    }
    case "report": {
      const e = createEngine({ learn: false });
      const seed = evaluate(e.index, e.seedCases(), { params: e.params, synonyms: e.synonyms });
      const learnedCases = e.learnedCases();
      const learned = learnedCases.length ? evaluate(e.index, learnedCases, { params: e.params, synonyms: e.synonyms }) : undefined;
      const { state } = loadParams(e.dir);
      const report = { seed: { ...summary(seed), misses: seed.misses.slice(0, 30) }, learned: learned && { ...summary(learned), misses: learned.misses.slice(0, 30) }, tuning: state.history ?? [], usage: usageStats(e.dir) };
      if (flags.has("--json")) out(json(report));
      else {
        out(`Seed: ${line(seed)}`);
        if (learned) out(`Learned: ${line(learned)}`);
        for (const m of report.seed.misses) out(clean(`  miss: "${m.prompt}" (${m.why}) wanted ${m.want?.join(" | ") ?? "-"} got ${m.got?.join(", ") ?? "-"}`));
      }
      return 0;
    }
    case "synonyms": {
      if (args[0] !== "add" || !args[1]) return usage(out);
      const group = args.slice(1).join(" ").split(",").map((s) => s.trim()).filter(Boolean);
      if (group.length < 2) return usage(out);
      const n = addLocalSynonyms(createEngine({ learn: false }).dir, group);
      out(clean(`Added synonym group (${group.join(", ")}). ${n} local groups.`));
      return 0;
    }
    case "cases": {
      if (args[0] !== "add" || args.length < 3) return usage(out);
      const id = safeId(args.at(-1));
      const prompt = args.slice(1, -1).join(" ").slice(0, 8000);
      if (!id) return usage(out);
      const e = createEngine({ learn: false });
      ensurePrivateDir(e.dir);
      appendPrivate(join(e.dir, "cases.jsonl"), `${JSON.stringify({ at: Date.now(), stems: [...new Set(tokens(prompt))].slice(0, 40), expect: [id], source: "user" })}\n`);
      out(clean(`Added a case: "${prompt}" -> ${id}.`));
      return 0;
    }
    case "ui": {
      const { startUi } = await import("./ui/server.mjs");
      const i = rest.indexOf("--port");
      const port = i >= 0 && /^\d{1,5}$/.test(rest[i + 1] ?? "") ? Number(rest[i + 1]) : 4711;
      await startUi({ port, open: !flags.has("--no-open"), out });
      return 0;
    }
    case "export-catalog": {
      const file = args[0];
      if (!file) return usage(out);
      const found = discover({ ...defaultRoots(), builtinsFile: BUILTINS });
      const slim = found.entries.map(({ id, kind, plugin, description, whenToUse, triggers, argHint, keywords, aliases, frontName, modelInvocable, userInvocable, pluginDescription }) => ({ id, kind, plugin, description, whenToUse, triggers, argHint, keywords, aliases, frontName, modelInvocable, userInvocable, pluginDescription }));
      writeFileSync(file, `${JSON.stringify(slim, null, 1)}\n`);
      out(`Wrote ${slim.length} components to ${file}`);
      return 0;
    }
    default:
      return usage(out, cmd ? 2 : 0);
  }
}

const summary = (m) => ({ cases: m.cases, top1: m.recall1, top3: m.recall3, top5: m.recall5, mrr: m.mrr, skip: `${m.skipOk}/${m.skipCases}`, low: `${m.lowOk}/${m.lowCases}` });

function usage(out, code = 2) {
  out("usage: conductor index | route \"<prompt>\" [--deep] [--json] | doctor | stats | bench | tune | rollback | report [--json] | synonyms add a,b,c | cases add \"<prompt>\" <id> | ui [--port N] [--no-open] | export-catalog <file>");
  return code;
}

const isMain = (() => {
  try {
    return Boolean(process.argv[1]) && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
})();
if (isMain) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    // A refused data folder (another user's, or a symlink) is reported plainly, without a stack.
    if (e instanceof UnsafeDataDir) {
      process.stderr.write(`conductor: ${clean(e.message)}\n`);
      process.exitCode = 1;
    } else throw e;
  }
}
