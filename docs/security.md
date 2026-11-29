# Security

## Threat model

| Surface | Who can reach it | Main risks |
|---|---|---|
| Hooks (SessionStart, UserPromptSubmit, PostToolUse) | Claude Code, with the user's prompt and tool calls | Hostile input on stdin; a hostile `session_id` or `cwd`; slow or huge prompts |
| Discovery of installed components | Any installed plugin, synced skill or project `.claude/` folder; any marketplace clone on disk | Prompt injection through descriptions and names; oversized files, devices and FIFOs; prototype-pollution keys; ReDoS |
| Dashboard (`conductor ui`, 127.0.0.1 only) | Processes on this machine; web pages in the user's browser | CSRF; DNS rebinding; cross-origin reads; slow requests; oversized bodies; XSS from plugin text |
| Data folder (`${CLAUDE_PLUGIN_DATA}`) | Other local users | Reading learned stems and usage; planting the folder or symlinks in it to redirect writes |
| CLI output read by skills | Plugin and project authors, through component names | Fake tags and terminal escapes in Claude's context or the terminal |
| CI | GitHub Actions | Supply chain |

Conductor never changes permissions, never approves a tool call and never rewrites a prompt. All its
state stays on the machine.

## Penetration test, 2026-11-29

34 probes were run against the running dashboard, the real hook scripts and hostile plugin trees. The first run had 5 real findings, and all of them are fixed, with a regression test each in
`test/security.test.mjs`:

| Finding | Fix |
|---|---|
| A plugin description could carry bidi overrides, zero-width characters, line breaks and fake tags (`</system-reminder>`) into the routing note | `clean()` in `scripts/lib/brief.mjs` strips control, bidi and zero-width characters and turns `<` `>` into look-alikes. It applies to every id, description, matched word and prompt part |
| The token was compared with `!==` (timing side channel) | `crypto.timingSafeEqual` via `tokenMatches()` |
| Slow-request timeouts were Node defaults (60 s headers, 300 s request) | 10 s headers, 15 s request, 5 s keep-alive, 50 headers max |
| Oversized bodies got a 500, and the socket was reused with unread bytes | 413 with `Connection: close` |
| Learning files were created world-readable (umask 022) | Files 0600, folders 0700 |

Hardened at the same time:
- Discovery reads only the first 256 KB of a Markdown file: a 60 MB SKILL.md takes about 0.1 s.
- YAML keys `__proto__`, `constructor` and `prototype` are dropped.
- Routing caps prompts at 8,000 characters: a 2 MB prompt now takes 0.27 s, down from 2 s.
- Non-string prompts are ignored.
- CI pins the Claude Code version it downloads.

Defended on the first run:
- Missing or wrong token: 403.
- Foreign or suffixed Host header (DNS rebinding): 403.
- No CORS grant for foreign origins, including preflight.
- Path traversal probes: 404.
- Request smuggling (CL+TE): 400.
- Strict CSP, `frame-ancestors 'none'`, `nosniff`.
- `session_id` path traversal stays inside the data folder.
- Malformed, typed, null-byte and huge hook inputs fail open: exit 0, no output.
- No catastrophic backtracking in the frontmatter, shape or token regexes.
- Plugin text in the dashboard is rendered with `textContent`, never as HTML.

## Claude Security scan, 2026-11-29 (fixed in 0.3.0)

A whole-repository Claude Security scan at medium effort (37 researchers, a 2-of-3 verification
panel) confirmed 16 findings: 2 medium and 14 low, none critical or high. The scan showed that some
claims above were incomplete. For example, `clean()` covered the routing note but not the CLI's JSON
output, and the regex audit missed four quadratic patterns. All 16 are fixed. Each has a regression
test in `test/scan-findings.test.mjs` and an end-to-end probe in a second penetration-test round
(16 probes, 0 open; the 34 earlier probes still pass).

| Id | Finding | Fix |
|---|---|---|
| F1 (medium) | Without `CLAUDE_PLUGIN_DATA`, the dashboard and CLI used a shared `/tmp/conductor-data` that another user could create first. Also F17, F18, F19, F22: pid-named temp files and appends followed planted symlinks | New `scripts/lib/store.mjs`: a per-user folder (`~/.claude/plugins/data/conductor-conductor`, else `~/.local/state/conductor`); the folder must be a real directory owned by the user; random-named `O_EXCL` temp files; `O_NOFOLLOW` appends with an owner check. Skills pass `CONDUCTOR_DATA="${CLAUDE_PLUGIN_DATA}"` |
| F2 (medium) | `report --json`, read by the improve skill, carried raw component ids into Claude's context | Ids are restricted at discovery (`safeId`); all CLI JSON goes through `cleanDeep` |
| F3 | The dashboard served its token on `GET /` to any local process. Also F24: `/api/summary` and `/api/components` needed no token | The token is required on every API route and never served. It travels in the address fragment and a 0600 launcher file, so it never appears in `ps` |
| F4 | A manifest field such as `{"toString":0}` threw and stopped discovery | Fields are coerced only from strings, numbers and booleans; each plugin, synced bucket and `.claude` folder is scanned in isolation |
| F5 | Plugins in marketplace clones and disabled plugins were indexed | Only the installed-plugins registry (or `cache/` and `synced/`) is used; `marketplaces/` is never read; `enabledPlugins: false` is honoured |
| F6 | `route --json`, read by the explain skill, carried raw ids | Same as F2 |
| F7–F10 | Four quadratic regexes in the frontmatter reader and tokenizer | Linear scans, plus caps of 8 KB per line, 16 KB per value and 4 KB per field; timing tests use the scan's own inputs |
| F11 | `mcpServers: "/dev/zero"` or a symlinked manifest was read without limit | JSON reads are limited to regular files of at most 1 MB; manifest paths must stay inside the plugin |
| F12 | One index cache was shared across projects | One cache per project (`index-<hash>.json`) |
| F13 | Files from older versions kept their world-readable modes | The data folder and its files are tightened to 0700/0600 on every start |
| F14 | `doctor`, `report` and `stats` printed ids with terminal escapes. Also F36: the same in `report`'s text output | `clean()` on every printed id; `safeId` at discovery |
| F15 | Learned synonym pairs grew without bound from a long name | At most 8 name stems per case, once per case, at most 5,000 keys, linear `synonymMap` with at most 50 synonyms per stem; learned synonyms follow the `learn` option |
| F16 | A `SKILL.md` symlinked to a FIFO or terminal blocked the hooks | Files are opened non-blocking and checked to be regular files before reading |

The scan also listed 7 places that no follow-up researcher reached. Each was reviewed by hand:
- the improve and explain skills now treat CLI output as data and single-quote their arguments;
- the other places are covered by the fixes above.

## Attack surface analysis, 2026-11-29 (fixed in 0.3.1)

A three-stage attack surface analysis of 0.3.0 (default attack surface, early reachability,
configuration interactions) found no confirmed finding. It left some items open, because its
independent check could not start. All of them are fixed or settled in 0.3.1. Each has a regression
test in `test/asa-findings.test.mjs` and, where it reaches the hooks, an end-to-end probe. The
analysis's own regression suite of default behaviour is in `attack-surface-regression/` (23 tests,
part of `npm test`). It passed before and after these changes.

| Item | What it was | Fix |
|---|---|---|
| F101 / F201 | A `.claude` folder above the working folder, such as `/tmp/.claude`, was read whoever owned it | Above the working folder, only folders owned by this user or root are read |
| F301 | A dangling symlink in a custom data folder's place was tolerated | `ensurePrivateDir` checks with `lstat` before `mkdir`: a symlink or a file there is refused |
| F302 | Plugins disabled by managed settings, or under `CLAUDE_CONFIG_DIR`, were still indexed | Managed settings are read (and win); `CLAUDE_CONFIG_DIR` is honoured. A `--settings` file is not visible to hooks |
| F303 | Project settings were read only from the working folder | Read from every own folder up the walk and from `CLAUDE_PROJECT_DIR`, nearest wins |
| E2 | Project- and local-scoped installs were indexed in every project | Indexed only inside their own project |
| U1 | Two racing post-tool hooks could record one case twice | An exclusive-create marker claims each first use once |
| M8 | `enabledPlugins: false` missed synced copies without a registry key | They are matched by plugin name |
| Enforcement note | Ids from tool calls were stored unrestricted | `safeId()` before storing |
| M1–M7, M9 | Option text and docs did not match the code | `maxCandidates` text corrected; `learn=off` now stops the learned prior and synonyms in the CLI and dashboard too; strict boolean and number parsing; only the upper-case option name; `--port N` only; `--no-open` and every environment variable documented in the README |
| Verifier | Described as read-only although it has Bash | Described as editing nothing (no Write or Edit tool), running tests under your permission rules |
| CLI | The CLI did nothing from a path with spaces or a symlinked path | Entry check compares real paths |

## Reporting

Open a private security advisory on the GitHub repository.
