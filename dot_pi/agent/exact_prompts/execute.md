---
description: Execute a committed implementation plan with review checkpoints
argument-hint: "[path-to-plan.md | trivial work prompt] [extra instructions]"
---
# Execute
Execution input:

> $ARGUMENTS

## Stage runner
For a `/stage-runner` attempt, submit the structured handoff via `submit_stage_handoff`. Do not push, publish, apply, or create a PR. Skip `resolve-worktree`, `feature-worktree`, and manual baseline/blob shell checks because `stage-runner` locks the canonical worktree and enforces those invariants deterministically; use the pinned plan for requirements and current plan as ledger. Treat every stop-and-ask rule below as a `blocked` handoff (`blocker`: `step`, `reason`, `evidence`, `nextAction`), never prose-only. Commit each completed slice with a Conventional Commit and leave a clean tree.

Execute a committed implementation plan. For trivial low-risk work (1–2 files, no behavioral change, clear validation), `/execute` may run directly from a bare prompt; for non-trivial bare prompts, stop and ask for `/plan`.

Use `resolve-worktree` (`$GLOB = **/plans/*/plan.md`) to resolve plan paths (or discover plans when invoked with no arguments) and switch to the owning worktree before reading or editing. Use `feature-worktree` before changing files.

<HARD-GATE>
Do not start implementation on `main` or `master` without explicit user consent. Do not skip the initial plan or prompt review. Do not continue past blockers, unclear instructions, scope changes, or repeated verification failures; stop and ask.
</HARD-GATE>

## Posture
Follow the plan's scope, requirements, and non-goals. A file path or internal mechanism listed in a task is a suggestion unless the plan or design marks it binding; preserve every requirement, acceptance criterion, safety boundary, agreed design decision, and verification contract. Within those boundaries, you own internal implementation choices and local edge-case resolution—test them against the real contract and note material resolutions in the plan ledger.

Verify every behavior change with focused tests that observe the real contract through public or supported interfaces and would fail if the behavior broke. Do not mock internal collaborators unless the repository treats that seam as public. You choose the implementation/test order; rerun verification after any refactor.

## Slice execution
An ungrouped plan executes all tasks and hands off once. For a plan with `### Slice N` headings, run `node "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/scripts/lifecycle-git.mjs" next-slice <plan-path>` to find the first slice with incomplete tasks and execute only that slice, then stop and hand off.

## Workflow
1. **Setup & review:** Resolve and read the full plan (or classify a bare prompt as trivial). Inspect git branch/status, affected files, tests, build commands, and referenced tickets/PRs. Load applicable skills and references via `skill-loader`.
2. **Preflight checks:** Verify the worktree starts clean with committed `plan.md` (if only expected lifecycle docs under `plans/<ticket-or-feature>/` are uncommitted, commit `design.md` first and `plan.md` second; stop if anything else is dirty). Stop and request an approved plan correction (or return a `blocked` handoff in stage-runner mode) only for real blockers: the baseline is broken, a task checkbox requires unavailable live credentials or depends on publication/merge/rollout, or an unresolved contradiction changes product scope, public API, security/permissions, schema/data migrations, rollout, or rollback. Do not block Preflight over minor phrasing or local boundary details when one fail-closed choice clearly satisfies the plan's goal and invariants; implement it, test it, and note it in the ledger. If a finding affects only a later slice or a post-publication gate, continue the current slice and report valid later checks as pending.
3. **Execute tasks in order:** Check whether intended work already exists before reimplementing. Run the specified verification for each task and check off `- [x]` only after verification passes. Stop after 3 focused attempts on the same failure. Do not weaken assertions or disable checks to obtain a pass.
4. **System-wide & maintainability pass:** Before finishing the slice, check callers, hooks, controllers, generated code, partial-failure/idempotency alignment, and affected docs/`AGENTS.md`. Read your diff as a maintainer without the plan—remove dead branches, redundant checks, unnecessary wrappers, or overlapping test cases while keeping behavior identical, and rerun verification if you edited anything.
5. **Ledger & commit:** Never commit a plan with an `**In progress**` marker. Record `**Execution writer:** <id>` inside the completed slice before committing (or in the execution plan for an ungrouped plan). If implementation disproved a plan assumption or revealed a surprise, record a learning candidate with `learning-candidates`. Commit with a Conventional Commit message (always commit slice and ledger in `/stage-runner`). Do not push.

## Stop Conditions
Stop and ask only when execution hits a genuine blocker: missing required dependencies/credentials/isolation, a conflict with repository guidance or loaded skills, or an unresolved decision that changes product scope, public API, security/permissions, schema, rollout, or rollback beyond the committed plan. Resolve minor internal implementation details autonomously and test them.

## Handoff
Report changed files, commands and results, `Skills loaded and used:` (per `skill-loader`), and follow-ups. Do not claim independent verification.

For a stage-runner attempt, submit the handoff via `submit_stage_handoff` instead of offering manual commands.

For a manual run, report the model ID from `## Current Model`:
Implementation model: `<name> (<provider-qualified-id>)`

Use one exact command per standalone `md` fenced block. Quote paths with spaces. Keep prose outside.

- If plan slices remain: offer only `/execute <absolute-plan-path>`.
- After the last slice or an ungrouped plan: offer `/verify <absolute-plan-path> --implemented-by <id>` (repeat `--implemented-by` for every distinct writer ID in the ledger; note to switch models with `/model` and start `/new`), and mention `/simplify <absolute-plan-path> --implemented-by <id>` as an optional pass before `/verify`.
- For planless work: offer `/verify --implemented-by <id> --task '<quoted-original-request>'` (escape `'` as `\'`; switch models with `/model` and run `/new`), with optional `/simplify --implemented-by <id> --task '<quoted-original-request>'`.
