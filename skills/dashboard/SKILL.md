---
name: dashboard
description: Opens the Conductor dashboard, a local web page with live routing, every indexed component, and learning and tuning history. Use when the user asks to open or see Conductor's dashboard or UI.
disable-model-invocation: true
---

# Conductor dashboard

Start it in the background with the Bash tool (run_in_background), then give the user the address
it prints. The address ends in `#t=...`, this launch's access key: give it only to the user, and
never write it to a file or a log.

`CONDUCTOR_DATA="${CLAUDE_PLUGIN_DATA}" node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" ui --port 4711`

If port 4711 is taken, use another, for example `--port 4712`. It listens on 127.0.0.1 only, so it
opens on this computer. In a remote or cloud session, add `--no-open`, tell the user that it runs on
that machine, and that `/conductor:explain <prompt>` shows the same routing in the chat. Stop it by
ending that background command.
