---
name: conduct
description: Orchestrates a large or multi-part task. It splits the task into parts, assigns the best installed skill or agent to each, runs independent parts in parallel subagents, verifies the result and reports. Use when a request has several separable deliverables, spans several skills or domains, or the user asks to orchestrate, parallelize or split up work. Start the task with "ultra" to run it as a multi-agent workflow.
argument-hint: "[ultra] <task>"
---

# Conduct

The task: $ARGUMENTS

The Conductor routing note for this prompt lists up to 8 matching components (skills, agents,
commands, workflows, MCP tools) or, for a multi-part task, the top 2 per part. Use it as the
shortlist; the choice is yours. If there is no note (the skill was loaded without
/conductor:conduct), choose from the session's skill and agent lists.

## Steps

1. **Goal.** Restate the goal in one or two sentences and list the success criteria you will check
   at the end. If something essential is ambiguous, ask one question first.
2. **Plan.** Split the task into parts. For each part name: what it produces, the component that
   fits best (from the routing note, or "direct" when none fits), and what it depends on. Show this
   plan as a short table before you start.
3. **Run.**
   - Parts that depend on nothing run **in parallel**: one background subagent each (Agent tool),
     with a self-contained brief: the goal, the inputs, the component to use (for a skill: "load
     the `<id>` skill with the Skill tool first"), and what to return. Tell each one: "Do not send,
     publish, pay, delete or deploy anything; return a draft instead."
   - Dependent parts run in order, each getting the outputs it needs.
   - **Pick the cheapest model that fits each part** (Agent tool `model`): `haiku` for parts with a
     clear skill match or mechanical work (lookups, formatting, summaries, filling a template);
     `sonnet` for open-ended writing, design or analysis; leave it unset (the session's model) only
     for hard reasoning, architecture and the final check.
   - A skill whose note says "only the user can start it" is suggested to the user, never forced.
4. **Verify.** Give the finished work to the `conductor:verifier` agent with the success criteria
   and the material itself (files, diff, document), not your conclusions. Fix every FAIL, then have
   those criteria verified once more.
5. **Report.** What was done per part, which components ran, what the verifier found, and anything
   left open. Keep it short.

## Ultra

If the arguments start with `ultra`, the user has asked for multi-agent orchestration: call the
Workflow tool with the plugin's workflow `conductor:conduct`, passing
`args: {"task": "<the task>", "routing": "<the routing note text, or empty>"}`. It plans, runs every
part in its own agent, verifies each part, and merges the results. Outside effects still need the
user's yes.

## Rules

- Every tool call still follows the user's permission mode. Do steps with an outside effect (send,
  publish, pay, delete, deploy) yourself, in the foreground, only after the user says yes.
- Don't invent components: use only ones in the routing note, the session's skill list, or built-ins.
