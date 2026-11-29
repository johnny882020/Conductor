---
name: conduct
description: Orchestrate a large or multi-part task: plan parts, assign the best installed skill or agent to each, run independent parts in parallel, verify, report. Use for /conductor:conduct or tasks spanning several skills; "ultra" runs it as a workflow.
argument-hint: "[ultra] <task>"
---

# Conduct

The task: $ARGUMENTS

The Conductor routing note for this prompt lists up to 12 matching components (skills, agents,
commands, workflows, MCP tools) and, for a multi-part task, the best matches per part. Use it as
the shortlist; the choice is yours.

## Steps

1. **Goal.** Restate the goal in one or two sentences and list the success criteria you will check
   at the end. If something essential is ambiguous, ask one question first.
2. **Plan.** Split the task into parts. For each part name: what it produces, the component that
   fits best (from the routing note, or "direct" when none fits), and what it depends on. Show this
   plan as a short table before you start.
3. **Run.**
   - Parts that depend on nothing run **in parallel**: one background subagent each (Agent tool),
     with a self-contained brief: the goal, the inputs, the component to use (for a skill: "load
     the `<id>` skill with the Skill tool first"), and what to return.
   - Dependent parts run in order, each getting the outputs it needs.
   - **Pick the cheapest model that fits each part** (Agent tool `model`): `haiku` for parts with a
     clear skill match or mechanical work (lookups, formatting, summaries, filling a template);
     `sonnet` for open-ended writing, design or analysis; leave it unset (the session's model) only
     for hard reasoning, architecture and the final check. Measured: Haiku with Conductor picked the
     right skill more often than Sonnet without it, at about a twelfth of the cost.
   - A skill whose note says "only the user can start it" is suggested to the user, never forced.
4. **Verify.** Give the finished work to the `conductor:verifier` agent with the success criteria
   and the material itself (files, diff, document), not your conclusions. Fix what it confirms.
5. **Report.** What was done per part, which components ran, what the verifier found, and anything
   left open. Keep it short.

## Ultra

If the arguments start with `ultra`, the user has asked for multi-agent orchestration: call the
Workflow tool with the plugin's workflow `conductor:conduct`, passing
`args: {"task": "<the task>", "routing": "<the routing note text>"}`. It plans, runs every part in
its own agent, verifies each part, and merges the results.

## Rules

- Every tool call still follows the user's permission mode; anything with an outside effect
  (send, publish, pay, delete, deploy) needs the user's OK at the time.
- Don't invent components: use only ones in the routing note, the session's skill list, or built-ins.
