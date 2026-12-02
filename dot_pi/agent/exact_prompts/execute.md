---
description: Execute a committed implementation plan with review checkpoints
argument-hint: "[path-to-plan.md | trivial work prompt] [extra instructions]"
---
# Execute
Execution input:

> $ARGUMENTS

## Stage runner
For a `/stage-runner` attempt, submit the private JSON handoff outside Git via `submit_stage_handoff`. Do not push, publish, apply, or create a PR. Skip `resolve-worktree`, `feature-worktree`, and manual baseline/blob shell checks because `stage-runner` locks the canonical worktree and enforces those invariants deterministically; use the pinned plan for requirements and current plan as ledger. Treat every stop-and-ask rule below as a `blocked` handoff (`blocker`: `step`, `reason`, `evidence`, `nextAction`), never prose-only. Commit each completed slice with a Conventional Commit and leave a clean tree.

Execute a committed implementation plan. For trivial low-risk work, `/execute` may also execute directly from a bare prompt after complexity triage.

Use the `resolve-worktree` skill to resolve plan paths with `$GLOB = **/plans/*/plan.md`. Switch context to the owning worktree before reading repository files or modifying code. The glob matches nested monorepo plans (e.g. `domains/compute/apps/<app>/plans/<ticket>/plan.md`), not only root `plans/`.

<HARD-GATE>
Do not start implementation on `main` or `master` without explicit user consent. Do not skip the initial plan or prompt review. Do not continue past blockers, unclear instructions, scope changes, or repeated verification failures; stop and ask.
</HARD-GATE>

## Input Handling
If the first argument resolves to a plan path, follow the normal plan workflow.

If the first argument names no plan path — for example, notes quoted from a design or a plan written in a different session — do not search worktrees for a plan that matches the argument's content. Plan discovery runs only when the command is invoked with no arguments. Treat the conversation as the bare prompt and apply the complexity triage below. If the input references lifecycle work that has no committed plan in this repository, say so and stop and ask whether to resume in the owning session or worktree, or run `/plan` here.

If invoked with no arguments, first use the `resolve-worktree` skill with `$GLOB = **/plans/*/plan.md` to discover existing plans across worktrees. If a plan is resolved, switch context to the owning worktree and follow the normal plan workflow. If no plan is found, treat the current conversation as the bare prompt and apply the complexity triage below.

If invoked with a bare prompt instead of a plan path, classify complexity before editing:

- **Trivial:** 1-2 files, no behavioral change, low risk, clear validation. Examples: typo fixes, comments, formatting, one-file non-behavioral config, or clearly mechanical updates. Proceed directly after checking branch/status and relevant files.
- **Non-trivial:** behavior, APIs, data, infrastructure, permissions, generated artifacts, rollout, multiple files, unclear validation, or meaningful review risk. Stop and ask the user to run `/plan` first.

Bare-prompt execution must not become planning inside `/execute`. If you need to invent scope, success criteria, rollout, test strategy, or behavior, stop and ask for `/brainstorm` or `/plan`.

## Worktree Policy
Before changing files, use the `feature-worktree` skill to continue in the plan's worktree or the correct feature worktree, or to create one.

## Posture
Follow the plan's scope, requirements, references, and non-goals. Check paths and commands against the repository.

Continue authorized work until the current step has a blocker. A later approval or live check is not a blocker unless it is a prerequisite for the current slice, changes its approved behavior or safety, or makes required pre-publication verification impossible. Do not treat a missing prerequisite for an explicitly post-publication action as a missing prerequisite for implementation.

Stay within the current step and user instructions. For all plans, including existing, resumed, and pinned plans, a path listed only in `**Files:**` is a suggestion. A path the plan or approved design requires stays binding. You may vary suggested files and internal mechanisms and resolve explicitly non-binding open questions without asking. Preserve every requirement, safety boundary, agreed design decision, and test or verification contract. If you cannot establish that the binding constraints for the current slice hold, stop before editing and ask. Otherwise, record each deviation in the plan ledger. Follow repository patterns and reuse existing tools and libraries unless the plan requires otherwise.

For testable behavior, run a focused failing test first and make the smallest passing change. If you refactor after green, rerun verification.

Complete the approved slice and its checks, or stop with a concrete blocker.

## Slice execution
A plan with no slice grouping executes all tasks as today and hands off once.

For a plan with `### Slice N` headings, run `node "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/scripts/lifecycle-git.mjs" next-slice <plan-path>` to find the first slice with incomplete tasks, and execute only that slice. After verification and ledger updates, stop and hand off; do not auto-run the remaining slices. A later `/execute` resumes at the next incomplete slice. If the user names a slice, execute it when it has no incomplete blockers. For a multi-slice plan, the terminal state is one verified slice increment with the plan updated as the ledger.

## Workflow
1. **Setup —** Resolve and read the plan completely, or classify the bare prompt as trivial before editing.
2. Satisfy the worktree policy before changing files.
3. **Review —** Inspect relevant guidance, git branch/status, files named by the plan or prompt, tests, build commands, package boundaries, and current repository state.
4. Load execution skills before editing. Use the `skill-loader` skill to determine which language and domain skills to read based on affected files, plus any skills explicitly named by the plan, and read their applicable references. Keep an execution-stage provenance record per the `## Provenance record` section of the `skill-loader` skill.
5. Inspect referenced tickets, PRs, reviews, or discussion threads. Classify missing actionable feedback by the first stage it affects. Apply the stop conditions below; record findings that affect only a later stage.
6. Re-check the plan or trivial prompt against the current codebase, repository instructions, loaded skills, and operational requirements (logs, metrics, traces, alerts, dashboards, runbooks, rollout, rollback, and ownership). Before any repository change, including recovery commits, check the full plan for stage-order conflicts. Confirm each post-publication check needs its stated trigger, can run before the action it gates, and does not replace required pre-publication evidence. If the current slice cannot run safely as approved or a required pre-publication check depends on publication, merge, or rollout, stop and request an approved plan correction. In stage-runner mode, return a blocked handoff. If a finding affects only a later slice or a post-publication gate, continue the current slice. Record the finding, evidence, owner, and action it blocks in the execution notes and handoff. Leave later checks pending; do not mark them complete, waive them, or move required pre-publication checks to a later stage.
7. For plan-based execution, verify the worktree starts with committed `plans/<ticket-or-feature>/plan.md` (and sibling `design.md` when expected). If lifecycle docs are uncommitted or untracked, recover only when the sole uncommitted changes are expected lifecycle artifacts under `plans/<ticket-or-feature>/`, committing `design.md` first and `plan.md` second.
8. Stop and ask if any uncommitted changes remain after recovery or if the stop conditions below apply.
9. **Execute —** Execute tasks in order (the first slice with incomplete tasks for a grouped plan, or the single approved change for bare-prompt trivial work).
10. For each task, update plan checkboxes as work progresses, run the specified verification or an equivalent check with the same required evidence, and mark steps complete only after verification passes. For plan-based work, maintain an `### Execution` subsection under `## Skills loaded and used`, preserving the planning record. Record `**Execution writer:** <id>` inside the completed slice before committing. For an ungrouped plan, record the writer ID in the execution plan. Keep the skill provenance subsection separate from the writer record. For bare prompts, track progress and skill provenance in chat.
11. Complete the plan's documentation and future-agent guidance task, including every required `AGENTS.md` inspection (or decide whether docs are unnecessary for trivial bare prompts).
12. **Prepare verification handoff —** Read changed code as a maintainer without the design or plan. Prefer clear names and structure. If an invariant, order, or fallback needs context, add a short comment next to the decision. Explain what would go wrong without it; do not restate the code.
    Run the final implementation-evidence commands, inspect `git status`, and confirm plan fidelity (every task in the current execution unit is complete, requirements and operational checks match the plan's risk level, no unapproved scope added, and deviations documented in the plan ledger).
13. Follow `## Handoff`. Do not run `/simplify` automatically.

The terminal state is implemented, verified changes with the plan updated as the progress ledger when a plan exists.

## Task Rules
1. Mark the current task or step as in progress in the plan file.
2. Before implementing the task, check whether the intended work is already present. If it is, verify it satisfies the task, mark it complete, and do not reimplement.
3. Read referenced patterns and files.
4. Find existing tests for affected behavior.
5. Perform only the current step.
6. Run the specified verification, or explain why an equivalent command is required before running it.
7. Mark the step complete only after verification passes.
8. If verification fails, debug only within the current step and plan scope. Stop after 3 focused attempts on the same failure.
9. Commit at the boundaries specified in the plan or when a logical unit is complete and its tests pass. In `/stage-runner`, always commit the completed slice and ledger. Use a Conventional Commit message that describes the change. A suggested message is not a reason to stop.

Do not disable a required check, weaken an agreed expectation, or change a tolerance merely to obtain a pass. If an expectation is wrong, stop and return to `/plan` for approval before changing it. Prompts and skills are advisory; CI, permissions, and required reviews provide enforcement.

Do not batch unrelated tasks or skip narrow tests because later tasks run broader ones. Do not batch all tests ahead of implementation or all implementation ahead of verification unless the plan explicitly requires that shape.

Keep tests on observable behavior through public or supported interfaces. Mock system boundaries (external APIs, time, randomness, databases, filesystems) when needed; do not mock internal collaborators unless the repository already treats that seam as public.

## Test Discovery
Before behavior changes, inspect tests named in the plan, nearby tests, importers, and integration/end-to-end suites. Add, update, or remove tests with the behavior; justify omissions. Cover distinct contracts and applicable happy, edge, failure, and integration paths without multiplying independent dimensions or repeating expensive scenarios (helper reuse alone does not prove nonredundancy). If missing coverage expands scope, stop and ask.

## Integration and operational evidence
For integration, reliability, performance, or cost checks, use the plan's comparable baseline and candidate workloads where applicable. Confirm isolation of mutable state, queues, background jobs, and downstream effects before exercising the candidate. Record mock limitations; mocked behavior alone cannot establish that a real integration works.

Query telemetry using the plan's selectors and observation window, and record the workload, candidate configuration, queries, and observed results separately from the interpretation. Insufficient traffic or telemetry makes the result inconclusive and cannot satisfy a required check; an empty error query alone is not evidence of success. If required isolation is missing, stop rather than run the experiment.

## System-Wide Check
Before marking a behavior task complete, check what else runs (callbacks, reconcilers, hooks, middleware, jobs, controllers, generated code), whether alternate entrypoints behave consistently, whether partial failure can leave durable state inconsistent, whether retry/idempotency/timeout strategies align across layers, and whether tests exercise the real integration path where needed. Skip only for leaf-node changes with no behavioral or integration impact.

## Stop Conditions
Stop and ask when a plan gap, conflict, or unavailable prerequisite prevents the current slice from meeting its binding requirements or safety boundaries, or prevents required pre-publication verification. Do not make unapproved changes to scope, behavior, API, schema, rollout, or rollback. For findings that affect only later work, follow the stage-order rule above. Return to plan review after a blocker is resolved or the user approves a plan change.

## Plan Updates
Use the plan file as the progress ledger:

- update checkboxes for completed work
- Never commit a plan with an `**In progress**` marker. Remove it before committing a completed slice.
- add short notes for deviations, failed verifications, equivalent commands, and refactors made after green
- maintain `### Execution` under `## Skills loaded and used` as stage metadata; this ledger update is not a plan scope change
- do not rewrite the committed plan unless the user approves a plan change
- when implementation reveals a wrong turn or disproves a plan assumption, record a learning candidate with the `learning-candidates` skill

For bare-prompt trivial work, report progress in chat and do not create a plan ledger.

## Handoff
After the final checks, report changed files, commands and results, skills (source, loading reason, and effect on execution), and follow-ups. Do not claim independent verification.

For a stage-runner attempt, write the requested handoff instead of offering manual commands. For a manual run, name the implementation model and stable provider-qualified ID from `## Current Model`; if absent, say so without guessing.

Implementation model: `<name> (<provider-qualified-id>)`

Use one exact command per standalone `md` fenced block. Quote paths with spaces. Keep prose outside. Omit commands with missing arguments.

For a manual plan run, if tasks remain, offer only `/execute <absolute-plan-path>` for the next unblocked slice; do not offer simplify, verify, or PR publication. After the last slice or an ungrouped plan, offer `/simplify <absolute-plan-path> --implemented-by <id>`; repeat `--implemented-by` for every distinct writer ID in the ledger. Do not guess missing IDs; ask.

For planless work, offer an optional `/simplify` handoff: `/simplify --implemented-by <id> --task <quoted-original-request>`. If skipped, select another model with `/model`, start `/new`, confirm `## Current Model`, then run `/verify --implemented-by <id> --task <quoted-original-request>`. If simplify runs, use its verify handoff. Preserve the original plan path or exact original task. Pass a task as one single-quoted Pi argument and escape each embedded apostrophe as `\'`.
