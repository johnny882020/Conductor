# Conductor: Software Detailed Design

| Version | Date | Status |
|---|---|---|
| 0.2.0 | 2026-11-29 | Built and tested: routing engine, hooks, self-improvement loops, orchestration skills, agents, workflow, dashboard |
| 0.3.0 | 2026-11-29 | Security release: all 16 findings of a Claude Security scan fixed (see `docs/security.md`) |
| 0.3.1 | 2026-11-29 | Attack surface analysis items fixed: ancestor-folder ownership, managed and project settings, install scope, race-free learning, strict options |

## 1. Purpose and scope

A typical Claude Code setup has hundreds of components; the reference machine has 403 skills, 45 agents, 38 commands, 8 workflows and 185 MCP servers across 45 plugins. Claude picks skills from a listing capped at about 1% of its context window, so descriptions of rarely used skills are dropped and the right component is often missed. Auto mode decides whether an action is safe, not which component fits. Conductor ranks every installed component against each prompt with a local index (no model call), adds a short factual routing note, and lets Claude decide. It orchestrates multi-part work on request and improves its own ranking from use.

**Non-goals:** changing permissions or approving tool calls; rewriting or blocking prompts; calling a model to route; sending data off the machine.

## 2. Design principles (Anthropic practice → decision)

| Practice | Decision |
|---|---|
| Start simple; add complexity only when it measurably helps (*Building effective agents*) | Lexical BM25F, no embeddings or model calls; every tuning change must beat the benchmark |
| Composable patterns: routing, orchestrator-workers, parallelization, evaluator-optimizer | Per-prompt routing note; `conduct` = orchestrator-workers with parallel subagents and an independent verifier; the tuner is an evaluator-optimizer loop |
| Transparency; a clear agent-computer interface | The note names each candidate, how to start it, matched words, task shape and confidence |
| Progressive disclosure, subagents for clean context (Claude Code best practices) | The note lists components without loading them; heavy work goes to subagents |
| Hook context ≤ 10,000 chars, factual not imperative (hooks reference) | Note ≤ 2,000 chars of statements; prompts untouched; hooks fail open |
| Success criteria and empirical evals first | 135 labelled cases on a fixed 680-component catalog graded on every change, in CI and inside the tuner |
| Least privilege, human approval for outside effects, privacy by default | No permission changes; upstream pull requests only with the user's OK; prompt text never stored |

## 3. Architecture

```mermaid
flowchart LR
  EV["Claude Code events"] --> SS["SessionStart"] & UP["UserPromptSubmit"]
  subgraph ENG["Local engine, no model call"]
    DI["discover"] --> IX["index: BM25F, cached"] --> RO["route: shape, rank, note"]
    PA[("params.json")] --> RO
  end
  SS --> DI
  UP --> RO -->|"additionalContext, max 2,000 chars"| CL["Claude decides"]
  CL --> CO["Skill / Agent / Workflow / MCP tool"] --> PT["PostToolUse"]
  PT --> LS[("usage, cases, synonyms")] --> RO
  LS --> TU["tuner with ratchet"] --> PA
  UI["Dashboard on 127.0.0.1"] --> RO & TU
```

| Module | Responsibility |
|---|---|
| `discover` | Plugin roots under `~/.claude/plugins` (highest version wins), user and project `.claude` folders, synced `anthropic-skills:*`, built-ins; names follow Claude Code (`plugin:skill`, `mcp__plugin_<p>_<server>`) |
| `index` | Tokenised fields and BM25F statistics, cached with an mtime fingerprint |
| `rank` | BM25F (name, when/triggers, description, meta) + trigger phrases + synonyms + intent, coverage and learned boosts × kind weight; every weight is a tunable parameter |
| `shape`, `route`, `brief` | Task shape (single, chain, parallel, research, review, code change); split parts at list items and action verbs; one routing pass per part; the note |
| `usage`, `tune`, `evaluate`, `engine` | Learning store; ratcheted tuner; grader; assembly shared by hooks, CLI and dashboard |
| `ui` | Zero-dependency dashboard: Rehearse (live routing), Orchestra (component browser), Practice log (learning, tune, undo, teach a word) |

## 4. Runtime flows

**Per prompt** (measured: about 185 ms including Node start; ranking 1–5 ms):
1. The hook receives the prompt. Slash commands (except `/conductor:conduct`), acknowledgements and prompts under 4 words are skipped.
2. The cached index is loaded. SessionStart re-discovers (about 50 ms) and rebuilds only when the fingerprint changed.
3. The task shape is classified; a multi-part prompt is ranked per part (at most 6).
4. The note lists up to 5 candidates (12 in conduct mode), the shape and the confidence. On low confidence it suggests `SearchPlugins` keywords.
5. The suggested ids are remembered for the session so the next tool use can be scored.

**`/conductor:conduct <task>`:** state the goal and criteria → plan parts with a component each → run independent parts as parallel background subagents with self-contained briefs → `conductor:verifier` checks the material, not the conclusions → report. `ultra` runs the plugin workflow (Plan → Run in dependency waves → Verify each part → Merge); typing it is the user's opt-in.

## 5. Recursive improvement

Every loop can only ratchet up; the engine decides, a model only proposes.

| Loop | Trigger | Change | Gate |
|---|---|---|---|
| 1 Usage prior | PostToolUse on Skill, Agent, Workflow | Decaying per-component and per-term boost (30-day half-life, capped) | Bounded |
| 2 Miss capture | The first component used after a routed prompt | A labelled case (stems + used id) in `cases.jsonl` | `learn` option |
| 3 Self-tuning | `conductor tune`, the dashboard, or detached after ≥ 20 new cases | Coordinate search over 15 parameters | Kept only if the training score improves **and** the held-out quarter of seed cases (never searched) and all skip/low checks don't regress; versioned, `rollback` |
| 4 Learned synonyms | A miss whose prompt words differ from the component's name | Pairs seen ≥ 3 times become synonyms | Switched on or off by the tuner under the same gate |
| 5 Claude in the loop | `/conductor:improve` | Proposed synonyms, cases and description fixes | Applied only on the user's approval; upstream pull request only with consent |

Loop 3 produced the shipped defaults: held-out top-1 rose from 63.6% to 75.8% and top-3 from 90.9% to 97.0%, with no seed regressions.

## 6. Data and privacy

All state lives in `${CLAUDE_PLUGIN_DATA}` on the local machine. Skills pass it to the CLI as `CONDUCTOR_DATA`, because the Bash tool does not export it; run standalone, the CLI uses `~/.claude/plugins/data/conductor-conductor` if present, else `~/.local/state/conductor`, never a shared temp folder. `store.mjs` is the only writer: it refuses a folder another user owns or a symlink, keeps folders 0700 and files 0600, writes through random-named exclusive temp files, and appends without following links:

| File | Contents |
|---|---|
| `index-<hash of project>.json` | Component index, one per project (20 kept) |
| `sessions/*.json` | Last suggestions |
| `usage.jsonl` | Component used, suggested, rank |
| `learned.json` | Hashed terms and synonym counts |
| `cases.jsonl` | Stems and the component used |
| `params.json` | Tuned weights and their history |
| `synonyms.local.json` | Words the user taught |

Prompt text, file contents and tool inputs and outputs are never stored, and nothing is sent anywhere. `learn=false` stops every learning write.

Discovery indexes only installed plugins (the installed-plugins registry when present, never marketplace clones) and skips plugins disabled in `enabledPlugins`. Untrusted text is bounded: regular files only, 256 KB per Markdown file, 1 MB per JSON file, manifest paths kept inside the plugin, 8 KB per frontmatter line, linear-time parsing, and ids limited to safe characters. Everything printed for Claude or a terminal goes through `clean()`.

The dashboard binds to 127.0.0.1 and refuses non-local Host headers (DNS rebinding). Every API request, reads included, needs a 128-bit per-launch token that the page never serves: it travels in the address fragment and a private launcher file. The page has a strict CSP with no external resources.

## 7. Quality

| Measure | Gate | Result |
|---|---|---|
| Line coverage (`scripts/`) | ≥ 90% | 97.1% (88 tests: unit, hooks as real processes, CLI, dashboard, security regressions, attack-surface regression suite) |
| Benchmark top-3 / top-1 | ≥ 85% / ≥ 60% | 96.3% / 84.4% (top-5 98.5%, MRR 0.901) |
| Skip and low-confidence cases | All pass | 4/4, 2/2 |
| Prompt hook latency | p95 < 300 ms | Tested in CI; about 185 ms typical |
| Offline classifier (161 prompts incl. 26 with no fitting skill) | Tracked | Accuracy 92.5%, PPV 96.2%, NPV 75.0%, AUC 0.954 |
| Live, 4 models, 420 runs | No harm; gain where it matters | PPV and specificity 100% everywhere; Haiku accuracy 48% → 65% (p = 0.013); Sonnet +3 points; Opus and Fable unchanged |
| Plugin manifest | `claude plugin validate --strict` | Passes |

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Wrong suggestions | Framed as suggestions, with confidence and matched words; Claude decides |
| Tuner overfitting or drift | Held-out gate, seed no-regression, bounded search, versioned params and rollback |
| Context bloat | 2,000-char cap; trivial prompts and slash commands skipped |
| Stale index | Fingerprint checked at each session start; 6-hour cache limit |
| Privacy | Local only, hashed prior, stems only in cases, `learn` opt-out |
| Hook failure or slowness | Fail open (exit 0, no output); cached index; tuner detached |
