export const meta = {
  name: 'conduct',
  description: 'Conductor ultra: plan a task into parts with the best-suited components, run every part in its own agent, verify each part independently, then merge',
  whenToUse: 'Large or multi-part tasks the user asked to run as a workflow (/conductor:conduct ultra <task>)',
  phases: [
    { title: 'Plan', detail: 'split the task into parts and assign a component to each' },
    { title: 'Run', detail: 'one agent per part, dependencies respected' },
    { title: 'Verify', detail: 'an independent check of every part' },
    { title: 'Merge', detail: 'combine the parts and report' },
  ],
}

const task = String((args && args.task) || args || '').trim()
const routing = String((args && args.routing) || '')
if (!task) throw new Error('conductor:conduct needs args.task')

const PLAN = {
  type: 'object',
  properties: {
    goal: { type: 'string' },
    criteria: { type: 'array', items: { type: 'string' } },
    parts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          brief: { type: 'string' },
          component: { type: 'string' },
          dependsOn: { type: 'array', items: { type: 'string' } },
          tier: { type: 'string', enum: ['fast', 'standard', 'deep'] },
        },
        required: ['id', 'title', 'brief', 'component', 'dependsOn', 'tier'],
      },
    },
  },
  required: ['goal', 'criteria', 'parts'],
}
const VERDICT = {
  type: 'object',
  properties: { ok: { type: 'boolean' }, problems: { type: 'array', items: { type: 'string' } } },
  required: ['ok', 'problems'],
}

phase('Plan')
const plan = await agent(
  `Plan this task for parallel execution.\n\nTask: ${task}\n\nConductor routing note (matching installed components; suggestions only):\n${routing || '(none)'}\n\n` +
    'Return the goal, 2-6 checkable success criteria, and 1-8 parts. Each part: a short id, a title, a self-contained brief ' +
    '(inputs, what to produce, what to return), the best-suited component id from the routing note or "direct", and the ids it depends on. ' +
    'Give each part a tier: "fast" for a clear skill match or mechanical work (lookups, formatting, summaries, templates), ' +
    '"standard" for open-ended writing, design or analysis, "deep" only for hard reasoning or architecture. ' +
    'Keep parts independent where possible. Do not run anything.',
  { label: 'plan', phase: 'Plan', schema: PLAN },
)
if (!plan || !plan.parts.length) return { error: 'planning failed', task }
log(`${plan.parts.length} parts: ${plan.parts.map((p) => `${p.id} (${p.component}, ${p.tier})`).join(', ')}`)

// Run parts in dependency waves; each part is verified as soon as it finishes.
const done = {}
const results = []
let pending = plan.parts.slice()
while (pending.length) {
  const ready = pending.filter((p) => (p.dependsOn || []).every((d) => done[d] !== undefined || !plan.parts.some((q) => q.id === d)))
  const wave = ready.length ? ready : pending.slice(0, 1) // a dependency cycle: run one to break it
  pending = pending.filter((p) => !wave.includes(p))
  const waveResults = await pipeline(
    wave,
    (p) => {
      const inputs = (p.dependsOn || []).filter((d) => done[d]).map((d) => `Output of ${d}:\n${done[d]}`).join('\n\n')
      const how = p.component && p.component !== 'direct' ? `Use the component ${p.component} (for a skill, load it with the Skill tool first).` : 'Do it directly.'
      // Cheapest model that fits: fast -> haiku, standard -> sonnet, deep -> the session's model.
      const model = p.tier === 'fast' ? 'haiku' : p.tier === 'standard' ? 'sonnet' : undefined
      return agent(`${p.brief}\n\n${how}\n\n${inputs}\n\nReturn the result itself (or the paths of files you changed) and a 2-line summary.`, { label: `run ${p.id} (${p.tier || 'deep'})`, phase: 'Run', ...(model ? { model } : {}) })
    },
    (out, p) =>
      !out || !String(out).trim()
        ? { part: p, out: '', verdict: { ok: false, problems: ['The part returned nothing, so there was nothing to verify.'] } }
        : agent(
        `Independently verify this part against its brief. Check the material itself; default to ok=false if you cannot check.\n\nBrief: ${p.brief}\n\nResult:\n${out}`,
        { label: `verify ${p.id}`, phase: 'Verify', schema: VERDICT, agentType: 'conductor:verifier' },
      ).then((v) => ({ part: p, out, verdict: v })),
  )
  for (const r of waveResults.filter(Boolean)) {
    done[r.part.id] = r.out
    results.push(r)
  }
}

phase('Merge')
const report = await agent(
  `Merge these parts into the final result for: ${task}\nGoal: ${plan.goal}\nSuccess criteria:\n- ${plan.criteria.join('\n- ')}\n\n` +
    results.map((r) => `## ${r.part.id}: ${r.part.title} (${r.part.component})\nVerified: ${r.verdict ? (r.verdict.ok ? 'yes' : 'no: ' + r.verdict.problems.join('; ')) : 'not checked'}\n${r.out}`).join('\n\n') +
    '\n\nReturn: the combined result, each criterion as met/not met with evidence, and open problems.',
  { label: 'merge', phase: 'Merge' },
)
return { goal: plan.goal, parts: results.map((r) => ({ id: r.part.id, component: r.part.component, verified: r.verdict ? r.verdict.ok : null, problems: r.verdict ? r.verdict.problems : [] })), report }
