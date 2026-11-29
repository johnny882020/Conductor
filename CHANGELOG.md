# Changelog

All notable changes to Conductor. Versions follow [Semantic Versioning](https://semver.org/).

## 0.3.1 (2026-11-29)

Security and correctness fixes from a three-stage attack surface analysis. Details are in
[docs/security.md](docs/security.md).

- **Folder ownership:** a `.claude` folder above the working folder is read only if you or root own
  it.
- **Data folder:** a symlink, a dangling link or a file in the data folder's place is refused.
- **Plugins left out:**
  - plugins disabled in managed settings, under `CLAUDE_CONFIG_DIR`, or in a project's settings
    seen from a subfolder;
  - project- and local-scoped installs, outside their own project;
  - disabled account-synced copies.
- **Learning:**
  - each prompt's first use of a component is recorded once, even under races;
  - ids from tool calls are restricted before they are stored;
  - `learn` off now stops every learned effect in the CLI and the dashboard too.
- **Options:** parsing is strict; only `CLAUDE_PLUGIN_OPTION_<KEY>` is read; number options have
  bounds; `--port N` and `--no-open` are documented.
- **CLI:** the CLI works from paths with spaces or symlinks.
- **Tests:** the analysis's 23-test regression suite joins `npm test` (88 tests), and CI runs on
  Linux, macOS and Windows.
- **Repository:** adds `SECURITY.md`, this changelog and `.gitattributes`.

## 0.3.0 (2026-11-29)

All 16 findings of a whole-repository Claude Security scan are fixed (2 medium, 14 low).

- **Private data store:**
  - a per-user folder, never `/tmp`;
  - ownership and mode checks;
  - temp files with random names and exclusive creation;
  - appends that never follow a link.
- **Dashboard:** the access key is required on every API route and is never served by the page.
- **Safe ids:** component ids are restricted at discovery, and all CLI output is cleaned.
- **Discovery:**
  - only installed, enabled plugins, never marketplace clones;
  - bounded and robust reads;
  - one index cache per project.
- **Parsing:** frontmatter and tokenizing run in linear time.
- **Learning:** learned synonyms are bounded.

## 0.2.0 (2026-11-29)

- Calibrated confidence.
- A shorter, firmer routing note (57% smaller).
- 40% less always-on context.
- Orchestration picks the cheapest fitting model for each part.
- Metrics: confusion matrix, PPV/NPV, AUC, McNemar.
- An evaluation over 420 live runs on four models.
- Hardening from the first penetration test.

## 0.1.0 (2026-11-28)

- **Routing:** a local BM25F index over every installed skill, agent, command, workflow and MCP
  server; three hooks; and a routing note on every prompt.
- **Self-improvement:**
  - usage prior;
  - miss capture;
  - learned synonyms;
  - a tuner with a no-regression ratchet and rollback;
  - the `/conductor:improve` skill.
- **Orchestration:** the `/conductor:conduct` skill, the orchestrator and verifier agents, and an
  orchestration workflow.
- **Dashboard:** a local dashboard.
