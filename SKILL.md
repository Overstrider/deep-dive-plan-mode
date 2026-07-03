---
name: deep-dive-plan-mode
description: Runs a fully autonomous deep-dive plan-then-execute pipeline for large or high-stakes tasks — an Opus ultraworker panel (parallel angles + synthesis, max effort) drafts the plan and its systemic-audit section, ExitPlanMode is only submitted once the audit and any genuinely ambiguous points are resolved, then after the user approves the plan a context-free Opus splitter breaks it into mini-tasks executed by parallel Sonnet XHIGH workers via the Workflow tool, ending in build/test verification and an adversarial review pass. Use when the user says "deep dive plan mode", "modo plano profundo", "faz um deep dive nisso", or asks to plan AND build something substantial end-to-end autonomously in one shot with minimal back-and-forth. Do NOT use for small edits, single-file fixes, pure research with no implementation (use deep-research), or when the user wants to co-design interactively step-by-step.
---

# Deep Dive Plan Mode

Opus plans, Sonnet builds. One prompt in, a fully-implemented and verified result out, with
questions only where a real hook or a genuine ambiguity requires one — never scattered, never
silent.

Bundled scripts (always reference by this absolute path, this skill's own directory):
- `C:\Users\loldi\.claude\skills\personal\deep-dive-plan-mode\scripts\plan-ultraworkers.js`
- `C:\Users\loldi\.claude\skills\personal\deep-dive-plan-mode\scripts\execute-plan.js`
- `C:\Users\loldi\.claude\skills\personal\deep-dive-plan-mode\references\systemic-audit-fallback.md`

## Phase 0 — Setup & hook detection (do this natively, not via Workflow)

1. If not already in plan mode, call `EnterPlanMode`.
2. Detect whether this repo gates `ExitPlanMode` with a systemic-audit hook, generically — never
   hardcode any specific repo's hook contents:
   - Read the merged `.claude/settings.json` (project, then user-level) for an entry under
     `hooks.PreToolUse` whose `matcher` is `"ExitPlanMode"`.
   - If found, `Read` the referenced hook script file (plain text, no need to execute it) and
     extract: the literal marker string it looks for (a `<!--...-->`-shaped HTML comment), and the
     numbered checks/headings it requires.
   - If no such hook is wired, there is no marker requirement — you'll still produce a lighter,
     repo-agnostic audit section using `references/systemic-audit-fallback.md` as the template, for
     the same rigor, but `ExitPlanMode` will succeed without any special marker.
3. Keep this result (`hookPresent`, `markerText`, `requiredHeadings`) as plain values — you'll pass
   them into the planning Workflow call next. Do not ask a subagent to re-derive them.

## Phase 1 — Planning: invoke the Workflow tool

Call the `Workflow` tool with:
```
scriptPath: "C:\Users\loldi\.claude\skills\personal\deep-dive-plan-mode\scripts\plan-ultraworkers.js"
args: {
  taskDescription: "<the user's task, verbatim>",
  repoRoot: "<absolute path to the repo you're working in>",
  hookPresent: <bool from Phase 0>,
  markerText: "<marker string, or null>",
  requiredHeadings: "<the checks/headings text, or null>",
  fallbackTemplate: "<contents of references/systemic-audit-fallback.md, if hookPresent is false>"
}
```
This spawns 3 fixed Opus angles in parallel (reuse-first, systemic-correctness/trust-boundary,
simplicity/YAGNI), synthesizes them into one plan, then drafts the `## Systemic audit` section —
flagging (not silently answering) any check it isn't confident about, or that names a missing
system design.

It returns `{ planMarkdown, auditSection, flags }`.

## Gate A — consolidated confirmation (native)

If `flags.length > 0`: issue **exactly one** `AskUserQuestion` call, bundling every flag as its own
question inside that single call (never one call per flag). Fold the answers into `auditSection`
before proceeding.

If there are no flags: proceed directly, no question asked.

## Phase 2 — write the plan file and call ExitPlanMode

1. Write `planMarkdown` + a `## Systemic audit` heading + `auditSection` (with Gate A's answers
   folded in, if any) + the exact marker line (if `hookPresent`) into the plan file this
   conversation already has active (the file named in your plan-mode system message).
2. Call `ExitPlanMode`.
3. If it's blocked (hook exit 2 / stderr reason): patch the audit section per the exact stderr
   instructions and retry. Bound this to 3 attempts total — if still blocked after 3, stop and tell
   the user plainly what's failing; don't spin silently and don't bypass the hook.
4. Once approved: this is a hard boundary. Everything below runs in the execution substrate
   (Workflow-spawned, context-free agents), not the live conversation.

## Phase 3 — materialize documento.md (native)

Immediately after approval:
1. `Read` the plan file (`~/.claude/plans/<slug>.md`).
2. `Write` it verbatim to `<repoRoot>/.claude/deep-dive-plans/<slug>/documento.md` (create the
   directory if needed). This repo-local copy — not the home-dir plan file — is what every
   downstream context-free agent will read. The home-dir plan file's "most-recently-modified"
   convention is too fragile to depend on once other work may be happening in parallel elsewhere on
   the machine.

## Phase 4 — execution: invoke the Workflow tool again

Call `Workflow` with:
```
scriptPath: "C:\Users\loldi\.claude\skills\personal\deep-dive-plan-mode\scripts\execute-plan.js"
args: { documentoPath: "<repoRoot>/.claude/deep-dive-plans/<slug>/documento.md", repoRoot: "<repoRoot>" }
```

This script splits the plan into mini-tasks (Opus, schema-validated, tagged with `risk_tier`),
executes them wave-by-wave with Sonnet XHIGH workers (worktree-isolated when a wave has more than
one task, with a git-integrator merge step between waves), verifies each task (one independent
reviewer for `risk_tier:"low"`, three adversarial reviewers for `risk_tier:"high"`), retries exactly
once on any failure before holding it, then runs a full build/test matrix and a final adversarial
review of the whole diff.

It can return in one of two shapes:
- `{ stage: 'blocked-on-confirmation', gate: 'B'|'C', tasks, flagged, crossTaskNotes? }` — see Gates
  B/C below.
- `{ stage: 'done', tasks, results, fullMatrix, diagnosis, review }` — proceed to Phase 5.

## Gates B & C — consolidated confirmation (native, only if the script returns `blocked-on-confirmation`)

Issue **exactly one** `AskUserQuestion` call bundling every entry in `flagged`. Append each answer
as extra context to that mini-task's `description` (or, for Gate C, feed it back into a fresh
worker attempt). Then call `Workflow` again on the same script, passing
`args: { documentoPath, repoRoot, resumeTasks: <tasks with answers merged>, crossTaskNotes }` so it
picks up where it left off without re-running the split.

In the common (unambiguous) case, neither gate fires and Phase 4 completes with zero
interruptions — that is the goal, not an edge case.

## Phase 5 — report (native)

Write `<repoRoot>/.claude/deep-dive-plans/<slug>/report.md` and give the user a concise inline
summary covering:
- Task name, audit status, model/effort matrix used (Opus max for planning/splitting/final review,
  Sonnet xhigh for workers, Sonnet high/medium for reviewers).
- A table of mini-tasks: id, description, `risk_tier`, terminal status, files changed, attempt
  count, verification outcome.
- Every question actually asked across Gates A/B/C, its answer, and what it unblocked — or state
  plainly that zero questions were needed.
- Build/verify status: per-task fast-gate results, separate from the full-matrix result; if the
  full matrix failed, the diagnosis outcome and whether a fix mini-task resolved it.
- Any items still held (`held_mechanical_failure` / `held_build_failed` / `held_verification_failed`)
  with a concrete next action for each.
- One line per original systemic-audit check, restating whether execution matched what the plan
  promised.
- Explicit scope of what did NOT run (e.g. no deploy was performed).

## Ground rules throughout

- Every subagent spawned by the two Workflow scripts is genuinely context-free: it sees only the
  prompt string it's given, never this conversation's history. Prompts must be self-contained.
- Never bypass or fake the audit marker — only write it once every check is honestly answered or
  explicitly flagged and resolved with the user.
- Never merge worker branches directly into a protected branch (`main`/`master`/`develop` or
  equivalent) — create one feature branch up front if needed, per this repo's own git-safety norms.
  The skill never adds push behavior of its own; whatever a repo's hooks already do with commits is
  untouched.
- One consolidated `AskUserQuestion` per gate, never one call per flagged item.
- On any failure (dead agent call, failed build, refuted verification), retry exactly once with the
  failure detail appended, then hold it for the report — never a third silent attempt, never an
  unbounded retry loop.
