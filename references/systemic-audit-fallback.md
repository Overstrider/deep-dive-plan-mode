# Generic systemic-audit template (no repo-specific ExitPlanMode hook detected)

Used by `scripts/plan-ultraworkers.js` when Phase 0 finds no `PreToolUse:ExitPlanMode` hook in the
target repo. Same rigor as a repo-specific audit, no special marker required — `ExitPlanMode` will
succeed normally once this section is written.

Answer each of the following in one short paragraph, referencing what the three planning angles
(reuse-first / systemic-correctness / simplicity) actually found. Any answer that reveals a real
gap, risk, or missing design must be flagged for the user, not silently resolved.

1. **CONCURRENCY / MULTI-USER SAFETY** — If this system has more than one user, process, or
   request in flight at once, does the plan hold up under that, or does it assume a single caller?
   Name what it handles and what it explicitly defers.

2. **TRUST BOUNDARY** — Does anything here cross a trust boundary (a client, an external API, an
   untrusted input, a different privilege level)? Is every value crossing that boundary validated
   on the trusted side, not merely on the sender's side? List what's trusted from where and why
   each is safe.

3. **DATA INTEGRITY / DUPLICATION** — Under retries, crashes, reconnects, or concurrent writers,
   could this duplicate or corrupt data (rows, files, state, money, counters)? Name the exact guard
   (uniqueness constraint, idempotency key, single-writer serialization, transaction) and any
   residual window.

4. **REUSE vs NEW** — Was the codebase searched for an existing mechanism first? An exact match →
   reuse it. A partial/analogous one → adapt it as the base, don't build a parallel system. Truly
   new → justify why nothing existing can serve as the base.

5. **MISSING SYSTEM DESIGN** — Does this task depend on a system that doesn't exist yet or isn't
   designed (e.g. it assumes an auth system, a job queue, a schema that isn't there)? If so: stop,
   don't implement inline, and flag it for the user to decide whether to design that system first.
