---
name: dashboard
description: Open the Conductor dashboard - a local page to try routing live, browse every installed skill and agent, see what Conductor has learned, and tune or undo its ranking. Use when the user asks to open, show or launch Conductor's dashboard, GUI or UI.
---

# Conductor dashboard

Start it in the background with the Bash tool (run_in_background), then give the user the address
it prints:

`node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" ui --port 4711`

If port 4711 is taken, use another, for example `--port 4712`. It listens on 127.0.0.1 only, so it
opens on this computer. In a remote or cloud session, tell the user it runs on that machine and that
`conductor route "<prompt>"` and `conductor report` show the same information in the terminal.
Stop it by ending that background command.
