# Conductor: Software Detailed Design

| Version | Date | Status | Scope |
|---|---|---|---|
| 0.1 | 2026-11-28 | Draft: routing engine and hooks built; `conduct` skill, loops 2–5 and `/conductor:improve` designed, not built | Claude Code plugin `conductor` |

## 1. Purpose and scope

A typical Claude Code install has hundreds of components. This machine has about 400 skills, 45 agents, 38 commands and 185 MCP servers across 45 plugins. Claude picks skills from a listing capped at about 1% of the context window, so the descriptions of rarely used skills are dropped and the right skill is often missed. Auto mode decides whether an action is safe, not which component fits. Conductor ranks every installed component against each prompt with a local index (no model call) and adds a short, factual routing note. Claude makes the final choice. `/conductor:conduct <task>` adds full orchestration.

**Non-goals**
- Changing permissions, approving tool calls or bypassing the user's permission mode.
- Rewriting or blocking prompts.
- Calling a model for routing, or sending any data off the machine.
- Choosing for Claude: the note offers candidates; Claude decides.

## 2. Design principles

| Source | Practice | Decision in Conductor |
|---|---|---|
| *Building effective agents* (Anthropic, Dec 2024) | Start simple; add complexity only when it improves outcomes | Lexical BM25F ranking first; tuning is accepted only when the benchmark improves |
| same | Composable patterns: routing, orchestrator-workers, parallelization, evaluator-optimizer | Routing note per prompt; `conduct` = orchestrator-workers with parallel subagents and an independent verifier; the tuner is an evaluator-optimizer loop |
| same | Transparency; clear agent-computer interface | Note shows matched terms, how to start each candidate, confidence; `doctor` lists undescribed components |
| Claude Code best practices | Progressive disclosure; subagents keep main context clean; plan, then verify | Note names components without loading them; `conduct` plans, delegates, verifies |
| Hooks reference | `additionalContext` ≤ 10,000 chars, factual not imperative; prompts cannot be rewritten; user privileges | Note ≤ 2,000 chars of statements; prompt untouched; hooks write only the plugin data folder |
| *Define success criteria*, *Create strong empirical evaluations* | Metrics first, offline eval set, automated grading | 135 labelled cases on a fixed 680-component catalog, graded by `bench.mjs` |
| Safety | Least privilege, approval for outside effects, privacy by default | No permission changes; PRs need the user's OK; prompt text never stored |

## 3. Architecture

```mermaid
flowchart LR
  EV["Claude Code events"] --> SS["SessionStart hook"]
  EV --> UP["UserPromptSubmit hook"]
  subgraph ENG["Local engine (no model call)"]
    DI["discover"] --> IX["index (BM25F, cached)"]
    IX --> RO["route: shape, rank, brief"]
  end
  SS --> DI
  UP --> RO
  RO -->|"additionalContext, max 2,000 chars"| CL["Claude"]
  CL -->|"final choice"| CO["Skill / Agent / Workflow / MCP tool"]
  CO --> PT["PostToolUse hook"]
  PT --> LS[("learning store")]
  LS -->|"usage prior"| RO
  LS --> TU["tuner (ratchet)"]
  TU --> PA[("params.json")]
  PA --> RO
```

| Module (`scripts/lib`) | Responsibility | Key function |
|---|---|---|
| `discover.mjs` | Plugins under `~/.claude/plugins`, user/project `.claude` folders, synced `anthropic-skills:*`, built-ins; newest copy of each plugin wins | `discover()`, `fingerprint()` |
| `frontmatter.mjs`, `text.mjs` | YAML frontmatter; words, stopwords, light stemmer | `parseFrontmatter()`, `tokens()` |
| `index.mjs` | BM25F fields (name 3, when/triggers 3, description 2, meta 0.6); JSON cache with fingerprint | `loadIndex()` |
| `rank.mjs` | BM25F + phrase boost + synonyms (0.5) + coverage, intent and learned-prior boosts × kind weight; confidence from score/scale and margin | `rank()`, `confidence()` |
| `shape.mjs` | Task shape (trivial, single, chain, parallel, research, review, code-change); split parts at list items and action verbs | `taskShape()`, `segments()` |
| `brief.mjs` | Routing note ≤ 2,000 chars, per-part lists for multi-part tasks; session note | `formatBrief()`, `sessionNote()` |
| `route.mjs` | One routing pass; skips trivial prompts and slash commands except `/conductor:conduct` | `route()` |
| `usage.mjs` | Usage log, decaying prior (30-day half-life) | `recordUse()`, `priorFor()` |
| `config.mjs`, `hookio.mjs` | Options from `CLAUDE_PLUGIN_OPTION_*`; hooks fail open | `readConfig()`, `safely()` |

Entry points: `session-start.mjs`, `prompt-submit.mjs`, `post-tool.mjs` (hooks) and `cli.mjs` (`index`, `route`, `stats`, `doctor`, `export-catalog`).

## 4. Runtime flows

**Per-prompt routing** (budget: hook p95 < 300 ms; measured about 185 ms including Node start)
1. `UserPromptSubmit` passes the prompt on stdin. Empty prompts and slash commands other than `/conductor:conduct` are skipped.
2. Load the cached index (`fast` mode: used as is if younger than 6 h). `SessionStart` re-discovers (about 50 ms) and rebuilds (about 70 ms) only when the fingerprint changed.
3. `taskShape()` classifies the prompt; trivial prompts (acknowledgements, fewer than 4 words) are skipped.
4. `rank()` scores all components (5–20 ms). A multi-part prompt is ranked per part (at most 6 parts).
5. `formatBrief()` writes the note: up to 5 candidates, each with kind, short description, how to start it and matched terms; then task shape and confidence. On low confidence it names keywords for `SearchPlugins`.
6. The hook returns the note as `additionalContext` and remembers the suggested ids for the session. Any error prints nothing and exits 0.

**`/conductor:conduct <task>`** (designed; skill not yet built). Routing runs in deep mode (12 candidates, 4 per part). Claude then (1) decomposes the task into parts, (2) assigns each part a component from the note, (3) runs independent parts as parallel background subagents with self-contained briefs, (4) has an independent verifier check the merged result, and (5) reports what was done and what failed. `/conductor:conduct ultra` runs the same plan through the Workflow tool, which the note marks as needing the user's opt-in. Every tool call follows the user's permission mode.

## 5. Recursive improvement

Five loops, each gated so routing quality can only ratchet up. The deterministic engine decides ranking; a model only proposes.

| # | Loop | Input | Change | Gate | Status |
|---|---|---|---|---|---|
| 1 | Usage prior | `PostToolUse` on Skill, Agent, Workflow: component used vs. suggested rank | Decaying per-component and per-term boost (capped) | Half-life 30 days; boost bounded | Built |
| 2 | Miss capture | Used component not suggested, or ranked > 3 | New labelled case (prompt stems + used id) in `cases.jsonl` | Only with `learn=true` | Designed |
| 3 | Self-tuning | `conductor tune`; started detached from `SessionStart` after ≥ 20 new cases | Bounded search over field weights, synonym weight, phrase, intent and coverage boosts, kind weights | Accept only if the combined score (seed + learned cases) improves **and** the seed benchmark does not regress; versioned, `tune --rollback` | Designed |
| 4 | Learned synonyms | Co-occurrence of prompt stems with the used component's name/description stems | Pairs seen ≥ 3 times become synonyms | Same ratchet as loop 3 | Designed |
| 5 | Claude in the loop | `/conductor:improve`: miss log and benchmark failures | Proposed synonym groups, trigger phrases, seed cases, description lint for other plugins | Applied locally only after the user approves; changes to Conductor are offered as a pull request with the user's OK | Designed |

## 6. Data and privacy

All files live in `${CLAUDE_PLUGIN_DATA}` on the local machine.

| File | Content | Written by |
|---|---|---|
| `index.json` | Component ids, descriptions, tokenised fields, BM25F statistics, fingerprint | Hooks, `conductor index` |
| `sessions/<id>.json` | Last suggested ids and hashed prompt terms | `UserPromptSubmit` |
| `usage.jsonl` | Time, tool, component id, suggested yes/no, rank | `PostToolUse` |
| `learned.json` | Per-component decayed counts and hashed terms (SHA-256, 10 chars) | `PostToolUse` |
| `cases.jsonl` (planned) | Stemmed prompt terms and the used component id | Loop 2 |
| `params.json` (planned) | Accepted ranking parameters with version history | `conductor tune` |

Never stored: prompt text, file contents, tool inputs or outputs, secrets. `learn=false` turns off all learning writes. Stems in `cases.jsonl` are readable words, unlike the hashes in `learned.json`; this is the cost of a usable eval set and is covered by the opt-out. Nothing is sent over the network.

## 7. Quality

| Metric | Gate | Current |
|---|---|---|
| Unit test line coverage (`scripts/lib`) | ≥ 90% | Suite not yet written |
| Benchmark top-3 (135 cases, 680-component catalog) | ≥ 85% | 91.1% |
| Benchmark top-1 | ≥ 60% | 71.9% |
| Top-5 / MRR | Tracked | 95.6% / 0.820 |
| Skip cases / low-confidence cases | All pass | 4/4, 2/2 |
| Hook latency | p95 < 300 ms | About 185 ms typical; p95 not yet tracked |

The benchmark (`node test/routing/bench.mjs`) is deterministic and free, so it runs on every change and inside the tuner's ratchet.

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Wrong suggestions | Framed as suggestions; Claude decides; matched terms and confidence shown |
| Overfitting, tuner drift | Ratchet on the fixed seed benchmark; bounded search; versioned params, `tune --rollback` |
| Context bloat | 2,000-char cap (last candidates dropped to fit); trivial prompts and slash commands skipped |
| Stale index | Fingerprint of ids and file mtimes, checked each session start; 6 h cache limit on prompts |
| Privacy | No prompt text stored; hashed terms in the prior; local only; `learn=false` |
| Performance | Cached index; no model or network call; tuner detached from hooks |
| Hook failure | `safely()` swallows errors and exits 0 (fail open) |
