# Attack-surface regression suite

This suite checks the basic functions of a default Conductor install. A gate that makes Conductor
reach less code must keep all of them working. The suite is meant to pass on the ungated install,
then pass unchanged with the gates applied. It has not been run: it was written by reading the
code, so run it before relying on it.

It needs Node.js 20 or newer and has no dependencies. It reads nothing from your real `~/.claude`
and uses no network. Each test builds a fake Claude Code home in the system temp folder: an
installed-plugins registry, one enabled and one disabled plugin, a marketplace clone, an
account-synced plugin, user and account skills, and a project whose own `.claude` folder sits
below a parent folder that has one too. All of those folders are created by you. The test that
checks private file modes is skipped on Windows.

| File | What it covers |
|---|---|
| `hooks.test.mjs` | The three hooks run as real processes: the SessionStart note and per-project index (also on resume, clear and compact); the routing note on a prompt, multi-part tasks and `/conductor:conduct`; silence on replies, slash commands and broken input; `showNote` and `learn=off`; PostToolUse learning from Skill, Agent and Workflow; the background tune after 20 new cases; private modes of the data folder |
| `discovery.test.mjs` | Plugin, user, account-synced, project (current folder and a parent folder), and built-in components; disabled plugins and marketplace clones left out; the registry and no-registry modes; project settings that disable a plugin; one index cache per project; Conductor's own skills, agents and workflow |
| `cli.test.mjs` | Every CLI command that a skill or the README names: `index`, `route` (text, `--json`, `--deep`), `doctor`, `stats`, `bench`, `synonyms add`, `cases add`, `report` (text and `--json`), `tune`, `rollback`, `export-catalog` and the usage text |
| `dashboard.test.mjs` | The dashboard on a real engine: the page and its assets, the token on every API call, the summary, component list and live routing, teaching a word, tune and undo, bad and oversized bodies, the Host-header check |
| `learning-config.test.mjs` | Default options and their bounds, the usage prior, learned synonyms, usage stats, the tuner's record and rollback, routing skips, the prompt cap and parallel parts |

## Run it on the ungated install

From the root of the checkout:

```bash
node --test attack-surface-regression/*.test.mjs
```

It takes about a minute: three tests run the tuner on the real seed cases, and one waits for the
background tune that SessionStart starts.

The checkout's path should contain no spaces or other characters that file URLs escape. The
background-tune test starts `scripts/cli.mjs` as its own process, and the CLI only runs when its
file URL equals `file://` followed by its path (`scripts/cli.mjs:161`).

## Run it with the gates applied

Apply the gate patches from the stage's `gates/` folder, then run the same command:

```bash
git apply --check <gate.patch> && git apply <gate.patch>
node --test attack-surface-regression/*.test.mjs
```

A gate whose file name starts with `waiting-` is waiting on a question to you, and one that starts
with `refuted-` or `unresolved-` is not to be applied. Every gate is unverified until this suite has
passed on your machine with it applied. To undo a gate, run `git apply -R <gate.patch>`.

A rewrite of a gate, by you or a maintainer, is new code, and needs the same review and the same
run of this suite.
