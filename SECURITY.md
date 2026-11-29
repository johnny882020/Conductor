# Security policy

## Reporting a vulnerability

Please report security problems privately. Use GitHub's **Report a vulnerability** button on the
[Security tab](https://github.com/johnny882020/Conductor/security/advisories/new) of this
repository, and do not open a public issue. Include what you found, how to reproduce it, and the
Conductor version (`.claude-plugin/plugin.json`).

You can expect an acknowledgement within a few days. A fix, or a plan for one, follows once the
report is confirmed. Fixed issues are listed in [CHANGELOG.md](CHANGELOG.md) and
[docs/security.md](docs/security.md).

## Supported versions

Only the latest release gets security fixes. Update with `/plugin marketplace update conductor`.

## What Conductor does and does not do

- It runs locally as Claude Code hooks and a CLI. It makes no network calls, and its only
  listener is the optional dashboard, which listens on 127.0.0.1 and needs a per-launch access key.
- It never approves tool calls, changes permissions or rewrites prompts. Claude Code's permission
  rules and Auto mode still apply to everything Claude does.
- What it learns stays in a private per-user folder (0700 for folders, 0600 for files). Prompt text
  is never stored, only stemmed words.

[docs/security.md](docs/security.md) has the threat model, three rounds of penetration tests, a
Claude Security scan and an attack surface analysis, with every finding and its fix.
