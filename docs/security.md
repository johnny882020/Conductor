# Security

## Threat model

| Surface | Who can reach it | Main risks |
|---|---|---|
| Hooks (SessionStart, UserPromptSubmit, PostToolUse) | Claude Code, with the user's prompt and tool calls | Hostile input on stdin; a hostile `session_id` or `cwd`; slow or huge prompts |
| Discovery of installed components | Any installed plugin, synced skill or project `.claude/` folder | Prompt injection through descriptions; oversized files; prototype-pollution keys; ReDoS |
| Dashboard (`conductor ui`, 127.0.0.1 only) | Processes on this machine; web pages in the user's browser | CSRF; DNS rebinding; cross-origin reads; slow requests; oversized bodies; XSS from plugin text |
| Data folder (`${CLAUDE_PLUGIN_DATA}`) | Other local users | Reading learned stems and usage |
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

## Reporting

Open a private security advisory on the GitHub repository.
