export const meta = {
  name: 'deep-dive-plan-mode:execute',
  description: 'Splits an approved documento.md into mini-tasks and executes them wave-by-wave with Sonnet XHIGH workers.',
  phases: [
    { title: 'Split', detail: 'opus, high effort, context-free — reads only documento.md' },
    { title: 'Execute', detail: 'sonnet xhigh workers, wave-based on depends_on, worktree isolation for concurrent waves' },
    { title: 'Verify', detail: 'full build/test matrix + adversarial review of the whole diff' },
  ],
}

const CONFIRM_FIELD = {
  type: 'object',
  properties: {
    flag: { type: 'boolean' },
    reason: { type: ['string', 'null'] },
  },
  required: ['flag', 'reason'],
}

const SPLIT_SCHEMA = {
  type: 'object',
  properties: {
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          files: { type: 'array', items: { type: 'string' } },
          acceptance_criteria: { type: 'array', items: { type: 'string' } },
          depends_on: { type: 'array', items: { type: 'string' } },
          touches_domain: { type: 'array', items: { type: 'string' } },
          risk_tier: { type: 'string', enum: ['low', 'high'] },
          needs_confirmation: CONFIRM_FIELD,
        },
        required: ['id', 'title', 'description', 'files', 'acceptance_criteria', 'depends_on', 'touches_domain', 'risk_tier', 'needs_confirmation'],
      },
    },
    cross_task_notes: { type: 'string' },
  },
  required: ['tasks', 'cross_task_notes'],
}

const WORKER_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    status: { type: 'string', enum: ['done', 'failed', 'needs_confirmation'] },
    summary: { type: 'string' },
    files_changed: { type: 'array', items: { type: 'string' } },
    needs_confirmation: CONFIRM_FIELD,
  },
  required: ['id', 'status', 'summary', 'files_changed', 'needs_confirmation'],
}

const REVIEWER_SCHEMA = {
  type: 'object',
  properties: {
    passed: { type: 'boolean' },
    reasons: { type: 'array', items: { type: 'string' } },
  },
  required: ['passed', 'reasons'],
}

const DIAGNOSIS_SCHEMA = {
  type: 'object',
  properties: {
    localized: { type: 'boolean' },
    taskId: { type: ['string', 'null'] },
    summary: { type: 'string' },
    fixDescription: { type: ['string', 'null'] },
    files: { type: 'array', items: { type: 'string' } },
  },
  required: ['localized', 'taskId', 'summary', 'fixDescription', 'files'],
}

function topoWaves(tasks) {
  const done = new Set()
  const waves = []
  let remaining = tasks.slice()
  while (remaining.length > 0) {
    const wave = remaining.filter((t) => t.depends_on.every((d) => done.has(d)))
    if (wave.length === 0) throw new Error('Unresolvable depends_on cycle in mini-tasks')
    wave.forEach((t) => done.add(t.id))
    waves.push(wave)
    remaining = remaining.filter((t) => !done.has(t.id))
  }
  return waves
}

function buildSplitPrompt(documentoPath) {
  return (
    `Read the file at ${documentoPath} (this is the only context you have — no prior conversation). ` +
    `It contains an approved implementation plan.\n\n` +
    `Decompose it into a list of self-contained mini-tasks. Each mini-task's "description" field ` +
    `must contain everything a fresh, context-free engineer needs to implement it — do not assume ` +
    `shared memory with any other agent or with this conversation.\n\n` +
    `For each mini-task, set "risk_tier" to "high" if it touches: a database/schema/migration or ` +
    `any persistent-state read/write; server-authoritative game or business-logic resolution; ` +
    `currency/inventory/trade/grant paths; a closed effect-primitive/verb/stat/trigger vocabulary ` +
    `(e.g. an abilities/traits system with a fixed, server-trusted set); auth/session/idempotency ` +
    `or cross-zone/cross-tenant hand-off; or anything the plan's own risk section flagged. ` +
    `Otherwise "low".\n\n` +
    `If a mini-task would require inventing something outside a closed/trusted vocabulary this ` +
    `repo defines (a new effect verb, stat, trigger kind, target kind, grant source, or wire ` +
    `message, if such a system exists here) — do NOT decide silently. Set ` +
    `needs_confirmation.flag=true with a clear reason, and add the relevant tag to touches_domain.\n\n` +
    `Fill "depends_on" with the ids of any mini-tasks that must land first (because they touch the ` +
    `same files, or one builds on the other's output). Mini-tasks meant to run concurrently must ` +
    `have disjoint "files" lists.\n\n` +
    `Also produce "cross_task_notes": shared context every worker should know (naming conventions, ` +
    `shared types, the overall goal) since none of them will see this conversation or each other's ` +
    `output directly.`
  )
}

function buildWorkerPrompt(task, notes, feedback) {
  const feedbackBlock = feedback ? `\n\nA previous attempt at this exact mini-task was rejected:\n${feedback}\nAddress this feedback specifically.` : ''
  return (
    `You are implementing ONE self-contained mini-task from a larger approved plan. You have no ` +
    `access to the rest of the plan or any conversation — only what is written here.\n\n` +
    `Mini-task: ${task.title}\n${task.description}\n\n` +
    `Expected files: ${task.files.join(', ') || '(not predetermined — use your judgement)'}\n` +
    `Acceptance criteria:\n${task.acceptance_criteria.map((c) => `- ${c}`).join('\n')}\n\n` +
    `Shared context from the plan split: ${notes}${feedbackBlock}\n\n` +
    `Implement this mini-task now. After implementing, run the build/test/typecheck command ` +
    `appropriate to the files you touched — check this repo's CLAUDE.md "Build/run/test" section ` +
    `if present, otherwise infer from Cargo.toml/package.json/pyproject.toml or equivalent. Report ` +
    `status "done" only if the implementation is complete AND that command passed; report "failed" ` +
    `with the exact error in "summary" if it did not. If you hit a genuine ambiguity not covered by ` +
    `the acceptance criteria, or you would need to touch a closed/trusted vocabulary (e.g. a new ` +
    `ability/trait primitive) that this repo requires asking about first, do not guess — report ` +
    `needs_confirmation with a clear reason instead of implementing around it.`
  )
}

function buildReviewerPrompt(task, worker, lens) {
  return (
    `Independently review the diff just produced for this mini-task, through this lens: ${lens}.\n\n` +
    `Mini-task acceptance criteria:\n${task.acceptance_criteria.map((c) => `- ${c}`).join('\n')}\n\n` +
    `Files the worker reports changed: ${worker.files_changed.join(', ')}\n` +
    `Worker's own summary: ${worker.summary}\n\n` +
    `Look at the actual diff yourself (git diff / git status against these files) — do not just ` +
    `trust the worker's summary. Default to failing (passed=false) if you are not confident the ` +
    `criteria are actually met, or — for a security/anti-cheat lens — any authoritative decision is ` +
    `trusted from a forgeable client-supplied value instead of validated on the authoritative side, ` +
    `or — for a concurrency/dupe lens — a retry, crash, reconnect, or hand-off could duplicate or ` +
    `corrupt state. Return passed=true only if you would sign off on this yourself.`
  )
}

function buildIntegratorPrompt(wave, repoRoot) {
  return (
    `Repo root: ${repoRoot}. The following mini-tasks were just implemented in isolated git ` +
    `worktrees, each on its own branch: ${wave.map((t) => t.id).join(', ')}.\n\n` +
    `Merge each of these branches back into the current working branch, one at a time, in the ` +
    `order given. If the current branch is a protected branch (main/master/develop or equivalent), ` +
    `STOP and report that a feature branch must be created first instead of merging directly into ` +
    `it — do not merge into a protected branch. If a merge conflict occurs, do not resolve it by ` +
    `guessing — report exactly which files conflicted and between which mini-tasks, and stop, ` +
    `leaving the merge in a clean, uncorrupted state.`
  )
}

function buildFullMatrixPrompt(results, repoRoot) {
  return (
    `Repo root: ${repoRoot}. All mini-tasks have reached a terminal state: ` +
    `${results.map((r) => `${r.id}=${r.status}`).join(', ')}.\n\n` +
    `Run the complete build/test/typecheck command matrix for this repo (read CLAUDE.md's ` +
    `"Build/run/test" section if present; otherwise run whatever build/typecheck/test commands are ` +
    `standard for the languages present, inferred from Cargo.toml/package.json/pyproject.toml or ` +
    `equivalent) — regardless of which specific mini-task touched which file, since this step ` +
    `exists to catch interaction bugs between mini-tasks that no single mini-task's own check could ` +
    `see.\n\nRespond with plain text: "PASSED" or "FAILED", followed by the exact command(s) run and ` +
    `their output.`
  )
}

function buildDiagnosisPrompt(fullMatrixOutput, repoRoot) {
  return (
    `Repo root: ${repoRoot}. The full build/test matrix just failed:\n\n${fullMatrixOutput}\n\n` +
    `Examine the current diff (git diff against the pre-run base, or git log of merged mini-task ` +
    `branches) to localize which mini-task most likely caused this failure. If you can confidently ` +
    `localize it to one mini-task, describe the fix needed. If you cannot localize it confidently, ` +
    `set localized=false rather than guessing.`
  )
}

function buildReviewPrompt(documentoPath, results, repoRoot) {
  return (
    `Repo root: ${repoRoot}. Read ${documentoPath} (the approved plan) and review the actual git ` +
    `diff produced by this run against it.\n\n` +
    `Mini-tasks and outcomes: ${JSON.stringify(results.map((r) => ({ id: r.id, status: r.status })))}\n\n` +
    `Check, adversarially: (1) does the diff actually satisfy the approved plan's systemic-audit ` +
    `answers — not just the plan's prose, the actual commitments made there? (2) was any genuine ` +
    `ambiguity encountered during execution silently resolved instead of being flagged for ` +
    `confirmation? (3) if this repo has a closed/trusted content vocabulary (e.g. an abilities/traits ` +
    `effect system), does the actual diff respect its closed set, not just what the plan claimed it ` +
    `would do? Report your findings plainly, including anything concerning even if no mini-task's ` +
    `own status flagged it.`
  )
}

async function runWorker(task, notes, isolated, feedback) {
  return agent(buildWorkerPrompt(task, notes, feedback), {
    model: 'sonnet',
    effort: 'xhigh',
    schema: WORKER_SCHEMA,
    isolation: isolated ? 'worktree' : undefined,
    phase: 'Execute',
  })
}

async function verifyLowTier(task, worker) {
  return agent(buildReviewerPrompt(task, worker, 'acceptance-criteria and trust-boundary check'), {
    model: 'sonnet',
    effort: 'medium',
    schema: REVIEWER_SCHEMA,
    phase: 'Execute',
  })
}

async function verifyHighTier(task, worker) {
  const lenses = [
    'correctness — does the diff do what the mini-task requires, including edge cases',
    'security/anti-cheat — is every authoritative decision still server-validated, does the diff trust or author a client-supplied value it should not',
    'concurrency/dupe — under retry, crash, reconnect, or hand-off, could this duplicate or corrupt state',
  ]
  const votes = await parallel(
    lenses.map((lens) => () => agent(buildReviewerPrompt(task, worker, lens), { model: 'sonnet', effort: 'high', schema: REVIEWER_SCHEMA, phase: 'Execute' }))
  )
  const validVotes = votes.filter(Boolean)
  const refutes = validVotes.filter((v) => !v.passed).length
  return { passed: refutes < 2, reasons: validVotes.filter((v) => !v.passed).flatMap((v) => v.reasons) }
}

async function runTaskWithVerification(task, notes, isolated) {
  let worker = await runWorker(task, notes, isolated, null)
  if (!worker) {
    worker = await runWorker(task, notes, isolated, null)
    if (!worker) {
      return { id: task.id, status: 'held_mechanical_failure', summary: 'agent call returned no result, twice', files_changed: [], needs_confirmation: { flag: false, reason: null } }
    }
  }

  if (worker.status === 'failed') {
    const retried = await runWorker(task, notes, isolated, worker.summary)
    worker = retried ?? worker
    if (worker.status === 'failed') {
      return { ...worker, status: 'held_build_failed' }
    }
  }

  if (worker.needs_confirmation?.flag) {
    return worker
  }

  const verify = task.risk_tier === 'high' ? await verifyHighTier(task, worker) : await verifyLowTier(task, worker)
  if (verify && !verify.passed) {
    const feedback = Array.isArray(verify.reasons) ? verify.reasons.join('; ') : String(verify.reasons)
    const retried = await runWorker(task, notes, isolated, feedback)
    if (!retried) return { ...worker, status: 'held_verification_failed', summary: feedback }
    if (retried.needs_confirmation?.flag) return retried
    const reverify = task.risk_tier === 'high' ? await verifyHighTier(task, retried) : await verifyLowTier(task, retried)
    if (reverify && !reverify.passed) {
      const reFeedback = Array.isArray(reverify.reasons) ? reverify.reasons.join('; ') : String(reverify.reasons)
      return { ...retried, status: 'held_verification_failed', summary: reFeedback }
    }
    return retried
  }

  return worker
}

phase('Split')

let tasks
let crossTaskNotes

if (args.resumeTasks) {
  tasks = args.resumeTasks
  crossTaskNotes = args.crossTaskNotes ?? ''
} else {
  log(`Splitting ${args.documentoPath} into mini-tasks...`)
  const split = await agent(buildSplitPrompt(args.documentoPath), { model: 'opus', effort: 'high', schema: SPLIT_SCHEMA, phase: 'Split' })
  tasks = split.tasks
  crossTaskNotes = split.cross_task_notes

  const flagged = tasks.filter((t) => t.needs_confirmation.flag)
  if (flagged.length > 0) {
    return { stage: 'blocked-on-confirmation', gate: 'B', tasks, crossTaskNotes, flagged }
  }
}

phase('Execute')

const waves = topoWaves(tasks)
const results = []

for (const wave of waves) {
  log(`Wave: ${wave.map((t) => t.id).join(', ')} (${wave.length} task(s))`)
  const useWorktree = wave.length > 1

  const waveResults = await parallel(wave.map((t) => () => runTaskWithVerification(t, crossTaskNotes, useWorktree)))
  results.push(...waveResults)

  if (useWorktree) {
    await agent(buildIntegratorPrompt(wave, args.repoRoot), { model: 'sonnet', effort: 'medium', phase: 'Execute' })
  }
}

const stillFlagged = results.filter((r) => r.needs_confirmation?.flag)
if (stillFlagged.length > 0) {
  return { stage: 'blocked-on-confirmation', gate: 'C', tasks, results, crossTaskNotes, flagged: stillFlagged }
}

phase('Verify')
log('Running full build/test matrix...')

const fullMatrixOutput = await agent(buildFullMatrixPrompt(results, args.repoRoot), { model: 'sonnet', effort: 'high', phase: 'Verify' })
const matrixPassed = typeof fullMatrixOutput === 'string' && fullMatrixOutput.trim().toUpperCase().startsWith('PASSED')

let diagnosis = null
if (!matrixPassed) {
  log('Full matrix failed — diagnosing...')
  diagnosis = await agent(buildDiagnosisPrompt(fullMatrixOutput, args.repoRoot), { model: 'sonnet', effort: 'high', schema: DIAGNOSIS_SCHEMA, phase: 'Verify' })
  if (diagnosis?.localized && diagnosis.taskId) {
    const fixTask = {
      id: `${diagnosis.taskId}-fix`,
      title: `Fix cross-task interaction: ${diagnosis.summary}`,
      description: diagnosis.fixDescription ?? diagnosis.summary,
      files: diagnosis.files ?? [],
      acceptance_criteria: ['full build/test matrix passes'],
      depends_on: [],
      touches_domain: [],
      risk_tier: 'high',
      needs_confirmation: { flag: false, reason: null },
    }
    const fixResult = await runTaskWithVerification(fixTask, crossTaskNotes, false)
    results.push(fixResult)
  }
}

log('Final adversarial review of the whole diff...')
const review = await agent(buildReviewPrompt(args.documentoPath, results, args.repoRoot), { model: 'opus', effort: 'high', phase: 'Verify' })

return {
  stage: 'done',
  tasks,
  results,
  fullMatrix: { passed: matrixPassed, output: fullMatrixOutput },
  diagnosis,
  review,
}
