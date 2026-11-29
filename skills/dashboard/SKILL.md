---
name: dashboard
description: Open the Conductor dashboard: live routing, every component, learning and tuning.
disable-model-invocation: true
---

# Conductor dashboard

Start it in the background with the Bash tool (run_in_background), then give the user the address
it prints. The address ends in `#t=...`, this launch's access key: give it only to the user.

`CONDUCTOR_DATA="${CLAUDE_PLUGIN_DATA}" node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" ui --port 4711`

If port 4711 is taken, use another, for example `--port 4712`. It listens on 127.0.0.1 only, so it
opens on this computer. In a remote or cloud session, tell the user it runs on that machine and that
`conductor route "<prompt>"` and `conductor report` show the same information in the terminal.
Stop it by ending that background command.
