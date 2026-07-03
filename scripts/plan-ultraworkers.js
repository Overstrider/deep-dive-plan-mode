export const meta = {
  name: 'deep-dive-plan-mode:plan',
  description: 'Opus ultraworker panel: three parallel planning angles, synthesis, and a systemic-audit draft.',
  phases: [
    { title: 'Explore angles', detail: 'reuse-first / trust-boundary / simplicity — opus, max effort, parallel' },
    { title: 'Synthesize', detail: 'merge the three angles into one coherent plan' },
    { title: 'Draft audit', detail: 'answer the systemic-audit checks, flag anything uncertain' },
  ],
}

const AUDIT_SCHEMA = {
  type: 'object',
  properties: {
    auditSection: { type: 'string' },
    flags: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          check: { type: 'string' },
          question: { type: 'string' },
        },
        required: ['check', 'question'],
      },
    },
  },
  required: ['auditSection', 'flags'],
}

const ANGLES = [
  {
    key: 'reuse-first',
    label: 'Proposal A (reuse-first)',
    prompt: (task, root) =>
      `Task: ${task}\nRepo root: ${root}\n\n` +
      `Propose an implementation approach for this task that maximizes reuse of existing code, ` +
      `architecture, functions, and patterns already in this repo. Search the codebase first. ` +
      `Prefer the smallest diff that solves the problem by extending or adapting what already ` +
      `exists rather than building something parallel to it. Write your proposal as: Problem, ` +
      `What already exists (cite exact files/functions), Approach, Files touched, Risks.`,
  },
  {
    key: 'trust-boundary',
    label: 'Proposal B (systemic-correctness / trust-boundary)',
    prompt: (task, root) =>
      `Task: ${task}\nRepo root: ${root}\n\n` +
      `Propose an implementation approach for this task focused on systemic correctness: ` +
      `concurrency-safety, persistence, validating any trusted value on the authoritative side ` +
      `(not the sender's side), and protection against duplication or corruption under crash, ` +
      `retry, reconnect, or hand-off. If this repo has no explicit server/client trust boundary, ` +
      `apply the same rigor generically (thread-safety, data integrity, idempotency). Write your ` +
      `proposal as: Problem, Correctness risks, Approach, Files touched, Residual risk.`,
  },
  {
    key: 'simplicity',
    label: 'Proposal C (simplicity / YAGNI)',
    prompt: (task, root) =>
      `Task: ${task}\nRepo root: ${root}\n\n` +
      `Propose the leanest possible implementation approach for this task: fewest new ` +
      `abstractions, no speculative flexibility, no new dependencies unless truly required, ` +
      `reuse of stdlib/native features before custom code. Write your proposal as: Problem, ` +
      `Approach, What you deliberately did NOT build and why, Files touched.`,
  },
]

phase('Explore angles')
log('Spawning 3 opus planning angles in parallel...')

const angleResults = await parallel(
  ANGLES.map((a) => () =>
    agent(a.prompt(args.taskDescription, args.repoRoot), {
      model: 'opus',
      effort: 'max',
      label: `angle:${a.key}`,
      phase: 'Explore angles',
    })
  )
)

phase('Synthesize')
log('Synthesizing the 3 proposals into one plan...')

const synthesisPrompt =
  `You are synthesizing three independent proposals for the same task into one coherent ` +
  `implementation plan.\n\nTask: ${args.taskDescription}\nRepo root: ${args.repoRoot}\n\n` +
  ANGLES.map((a, i) => `${a.label}:\n${angleResults[i] ?? '(this angle failed to return — proceed without it)'}`).join('\n\n') +
  `\n\nMerge these into ONE plan with sections: Problem, Approach, Design, Steps, Risks. Resolve ` +
  `disagreements between the proposals explicitly (state which one wins and why) rather than ` +
  `averaging them. Output plain markdown, no preamble, no meta-commentary about the synthesis process.`

const planMarkdown = await agent(synthesisPrompt, { model: 'opus', effort: 'max', phase: 'Synthesize' })

phase('Draft audit')
log('Drafting the systemic-audit section...')

const hookContext = args.hookPresent
  ? `This repo gates ExitPlanMode with a hook. It requires a "## Systemic audit" section ` +
    `answering the checks below, ending with this exact marker on its own line: ${args.markerText}\n\n` +
    `Required checks:\n${args.requiredHeadings}`
  : `This repo has no ExitPlanMode gate hook detected. Still produce a "## Systemic audit" ` +
    `section with the same rigor, using this generic template (no special marker is required):\n\n` +
    `${args.fallbackTemplate ?? ''}`

const auditPrompt =
  `${hookContext}\n\nHere is the synthesized plan:\n\n${planMarkdown}\n\n` +
  `Answer every check above in one short paragraph each, grounded in the plan and the three ` +
  `proposals' cited reuse/risk findings. For ANY check you are not fully confident about, or that ` +
  `reveals a genuine gap, risk, or missing system design, do NOT answer it silently — instead add ` +
  `an entry to "flags" with the check name and the exact question that needs the user's input. ` +
  `Never guess on a check naming a missing system or an unresolved ambiguity — flag it instead.`

const audit = await agent(auditPrompt, {
  model: 'opus',
  effort: 'max',
  schema: AUDIT_SCHEMA,
  phase: 'Draft audit',
})

return { planMarkdown, auditSection: audit.auditSection, flags: audit.flags }
