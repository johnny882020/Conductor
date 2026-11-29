# Conductor

**An orchestrator for Claude Code.** For every prompt, Conductor finds the best-suited skills,
agents, commands, workflows and MCP tools you have installed, and hands Claude a short routing note.
Claude makes the final pick and runs them, fanning out to parallel subagents when a task splits.
Conductor also gets better the more you use it.

![Conductor icon](.claude-plugin/icon.png)

## Why

A typical setup has hundreds of skills, but Claude sees them through a listing capped at about 1% of
its context window. Once that fills up, the descriptions of the skills you use least are dropped, so
Claude often doesn't know the right one exists. Auto mode decides whether an action is safe to run,
not which skill fits. Conductor fills that gap.

## Install

```bash
/plugin marketplace add johnny882020/Conductor
/plugin install conductor@conductor
```

Needs Node.js 20 or newer and Claude Code 2.1.332 or newer. There are no npm dependencies. The
installer may say that 4 options are "not yet set": that is fine, the defaults apply until you
change one with `/plugin configure conductor@conductor`.

## What happens

| When | Conductor |
|---|---|
| A session starts | It indexes every installed component in about 50 ms, rebuilding only when something changed, and tells Claude it is active. |
| You send a prompt | It ranks components (BM25F over names, triggers and descriptions, plus synonyms, task shape and what you've used before) in a few milliseconds. It then adds a routing note of 2,000 characters at most: the candidates, how to start each one, the task shape and how confident it is. |
| The task has several parts | It routes each part on its own and suggests running independent parts as parallel subagents. |
| Claude starts a skill or agent | It records what was used, to learn from it. |
| You type `/conductor:conduct <task>` | It runs full orchestration: plan, assign, run in parallel, verify independently, report. `ultra` runs it as a multi-agent Workflow. |

Conductor never changes permissions, never approves a tool call and never rewrites your prompt. Your
permission mode, including Auto mode, applies to everything as usual.

## It improves itself, safely

| Loop | What it does |
|---|---|
| Usage prior | Components Claude actually uses get a small, decaying boost (30-day half-life). |
| Miss capture | Every routed prompt and what Claude then used becomes a labelled case, kept on your machine. |
| Self-tuning | `conductor tune` (and a background run after every 20 new cases) searches the ranking weights. A change is kept only if it routes your cases better **and** a held-out set never used for tuning doesn't get worse. Every change is versioned; `conductor rollback` undoes the last one. |
| Learned synonyms | When you say a thing differently from a skill's description, the pairing is learned after it happens 3 times. |
| You in the loop | `/conductor:improve` has Claude review the misses and propose synonyms, test cases and description fixes. Only what you approve is applied. |

The shipped defaults came from this loop. On the 135-prompt benchmark it lifted held-out top-1 from
64% to 76% and top-3 from 91% to 97%.

## Does it work? Measured on four models

420 live runs on 60 prompts that were never used for tuning ([full report](docs/evaluation-2026-11-29.md)):

| Model | Accuracy without → with Conductor | Paired change |
|---|---|---|
| Haiku 5.5 | 48% → **65%** | 12 better, 2 worse, p = 0.013 |
| Sonnet 5.5 | 55% → 58% | not significant |
| Opus 5.5 and Fable 5.2 | 77–80%, unchanged | — |

Conductor never pointed Claude to a wrong skill: PPV and specificity were 100% on every model.

**Better results for less:** Haiku with Conductor beat Sonnet without it, at about 1/12 the cost.
`/conductor:conduct` uses this by giving clear, skill-backed parts to Haiku subagents. Offline, on 161
prompts, Conductor's routing scores 92.5% accuracy, 96% PPV and an AUC of 0.95.

## The dashboard

```bash
/conductor:dashboard          # or, from a clone: npm run ui
node scripts/cli.mjs ui --port 4712 --no-open   # another port; print the address without opening a browser
```

The dashboard runs on your own machine and has three views:

- **Rehearse:** type any task and watch it routed live. Confidence is shown as a musical dynamic: **ff** strong, **mf** reasonable, **pp** weak.
- **Orchestra:** every component, grouped by plugin.
- **Practice log:** what was learned, routing quality, *Tune now* / *Undo last tune*, and *Teach it a word*.

It binds to 127.0.0.1 only and checks the Host header. Every request to its API, reads included,
needs a per-launch access key. The key is never served by the page: it is in the address the
dashboard prints (after `#t=`) and opens for you, so keep that address to yourself.

## Commands

`conductor route "<prompt>" [--deep] [--json]` · `doctor` · `stats` · `bench` · `tune` · `rollback` ·
`report [--json]` · `synonyms add a,b,c` · `cases add "<prompt>" <id>` · `ui` · `index`

Skills: `/conductor:conduct`, `/conductor:explain`, `/conductor:improve`. Agents: `conductor:conductor`
(orchestrator) and `conductor:verifier` (an independent check: it has no Write or Edit tool and
changes nothing, but it can run tests through Bash under your permission rules).

## Options

| Option | Default | Meaning |
|---|---|---|
| `maxCandidates` | 5 | Candidates per routing note (1–12) |
| `minWords` | 4 | Shorter prompts are not routed |
| `learn` | on | Record what was used, to improve. Off means nothing is recorded |
| `showNote` | off | Also show a one-line routing summary in the chat |

Optional lean mode: Conductor surfaces the relevant skills itself, so you can shrink Claude Code's own
skill listing with `"skillListingBudgetFraction": 0.002` in `~/.claude/settings.json`. Measured
saving: about 2–4% of tokens.

## Privacy

Everything stays in the plugin's data folder on your machine: `${CLAUDE_PLUGIN_DATA}`
(`~/.claude/plugins/data/conductor-conductor`). Run standalone, the CLI uses that folder if it
exists, else `~/.local/state/conductor`, never a shared folder such as `/tmp`. The folder is
private to you (0700, files 0600), and Conductor refuses a folder that someone else owns or that is
a symlink.

| File | What it holds |
|---|---|
| `index-<project>.json` | Component names and descriptions, one cache per project |
| `usage.jsonl` | Which component was used and whether it was suggested |
| `learned.json` | Hashed terms and synonym counts |
| `cases.jsonl` | Stemmed words, e.g. "slid deck investor", and the component used |
| `params.json` | The tuned ranking weights |

Prompt text itself is never stored, and nothing is sent anywhere. Set `learn` to off to record
nothing and to stop every learned effect (usage prior and learned synonyms) in the hooks, the CLI
and the dashboard.

## Which plugins are indexed

Only plugins Claude Code installed: the entries of `~/.claude/plugins/installed_plugins.json`
(project- and local-scoped installs only inside their own project), or, without that registry,
`plugins/cache/` and the account-synced copies. Marketplace clones are never read. A plugin set to
`false` in `enabledPlugins` is left out, from user settings, the project's `.claude/settings.json`
and `settings.local.json` (in the working folder, its parents and `CLAUDE_PROJECT_DIR`, nearest
wins) and managed settings (which win over all). A `--settings` file given on Claude Code's command
line is not visible to hooks, so it cannot be honoured. Project `.claude` folders above the working
folder are read only when you or root own them.

## Environment variables

| Variable | Effect |
|---|---|
| `CLAUDE_PLUGIN_DATA` | Set by Claude Code for hooks; the data folder. Skills pass it to the CLI as `CONDUCTOR_DATA` |
| `CONDUCTOR_DATA` | The data folder for the CLI and dashboard. It must be a private folder of yours: Conductor refuses one that another user owns, or a symlink or file in its place |
| `CLAUDE_CONFIG_DIR` | Claude Code's configuration folder, used instead of `~/.claude` |
| `CONDUCTOR_CLAUDE_HOME` | Overrides the configuration folder for Conductor only (tests) |
| `XDG_STATE_HOME` | Base of the standalone data folder (`$XDG_STATE_HOME/conductor`) |
| `CLAUDE_PROJECT_DIR` | Set by Claude Code; the project whose `.claude` folder and settings are read |
| `CONDUCTOR_DEBUG` | When set, hooks print the error to stderr instead of failing silently |
| `CLAUDE_PLUGIN_OPTION_<KEY>` | The plugin options, set by Claude Code from your settings (`MAXCANDIDATES`, `MINWORDS`, `LEARN`, `SHOWNOTE`). A value that is empty or not understood keeps its default; booleans take true/1/yes/on and false/0/no/off |

## Development

```bash
npm test          # 88 tests: unit, hooks as real processes, CLI, dashboard, benchmark gates
npm run coverage  # requires >= 90% lines (currently about 97%)
npm run bench     # offline routing benchmark with misses
npm run validate  # claude plugin validate --strict
```

Design: [docs/SDD.md](docs/SDD.md). License: MIT.
