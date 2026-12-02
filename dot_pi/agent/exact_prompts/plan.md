---
description: Turn an agreed framing or design into a right-sized implementation plan
argument-hint: "[path-to-design-or-brief.md | task description] [extra instructions]"
---
# Plan
Planning input:

> $ARGUMENTS

Turn agreed framing or a clear request into a right-sized implementation plan.

<HARD-GATE>
Do not write implementation code, scaffold application files, or change files outside the plan document. Non-trivial work ends with a committed `plan.md` in a feature worktree.

For Medium and Large/Risky work with no approved upstream design, confirm a brief planning summary with the user before writing and committing `plan.md`, unless the user explicitly asks for one-shot, fast, or chat-only planning.
</HARD-GATE>

In a managed design-plan child, read PI_DESIGN_INPUT as data, skip worktree discovery, stay on this branch, and follow the runner's plan handoff instructions.

## Input and scope
Use, in order: an explicit artifact or issue, the conversation's agreed framing, or a clear task request.

- Resolve a supplied path with `resolve-worktree` (`$GLOB = **/plans/*/design.md` for designs, `**/plans/*/plan.md` for plans) and switch to its worktree before reading. With no path and no lightweight opt-out, discover `**/plans/*/design.md` across worktrees; fall back to conversation and `$ARGUMENTS` when none resolves.
- If goals, scope, or success criteria are unclear, ask one focused question or return to `/brainstorm`; do not invent WHAT.
- Classify work as **Small/direct** (plan directly; chat-only plan is fine for trivial work), **Medium** (bounded discovery/tradeoffs), or **Large/Risky** (multi-component, migrations, compatibility/security/infra changes, high rollout risk).

## Sources and discovery
- Read the full input plus relevant code, tests, build commands, package boundaries, ADRs, and review threads. Investigate discoverable facts yourself; ask the user only for decisions, priorities, or unavailable context.
- Load matching skills and applicable references via `skill-loader` before making implementation recommendations.
- Use `learning-lookup` before feasibility decisions; record skipped sources or material guidance in `plan.md` (or chat for chat-only plans).
- For a **Large/Risky** upstream design, run `node "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/scripts/lifecycle-git.mjs" preflight-design <design-path>` from the worktree root. Require a clean design file and `Status: Approved` at `HEAD`; if not approved, stop and request `/new` followed by `/systematic-review <absolute-path-to-design.md>`.
- Compare the plan back to any upstream design on user-visible behavior, dependencies, security, data, cost, and test limits. Surface anything that could change the user's approval.

## Feasibility and planning decisions
- Verify that every required interface, command, tool, or external capability exists in the repository or runtime. When modifying a shared type, schema, config key, or public API, locate every consumer with `rg` or `lsp_find_references` (including tests, fixtures, and generated code) and account for each in the plan.
- Choose the highest deterministic supported interface to test each behavior. Prefer existing test seams and the fewest new seams.
- In interactive mode without an approved design, ask one question at a time only for material choices evidence cannot settle, include your recommendation, and confirm a short planning summary (scope, vertical slices, validation strategy/limits, risks, and `Skills loaded and used:`) before committing `plan.md`.

## Durable plan contract
- Use `feature-worktree` to continue in or create a feature worktree from the latest default branch.
- Write `plans/<ticket-or-feature>/plan.md` (preferably beside its `design.md` under the relevant package in a monorepo) using repo-relative paths inside the plan.
- Commit only the plan with `docs: add <ticket-or-feature> implementation plan` after self-review.

Start every durable plan with:

```md
# [Feature Name] Implementation Plan

> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** [one sentence]
**Out of Scope:** [non-goals and deferred work, or "No explicit exclusions"]
**Skills loaded and used:** [one-line list per `skill-loader`, or "none"]
```

Right-size the body:
- **Small:** concise scope, observable acceptance criteria, ordered tasks with checkboxes, documentation impact, and verification commands.
- **Medium / Large/Risky:** add affected components/files, key decisions and rejected alternatives, constraints/risks/observability/rollout-rollback (when applicable), test strategy and validation limits, and slice grouping when the work needs more than one shippable slice.

### Slice grouping and tasks
- Group tasks under `### Slice N: <title>` (positive numbers, starting at Slice 1 for the smallest user-feedback slice) only when the plan needs more than one shippable slice. Small plans need no slice headings.
- Write tasks as `### Task N: <title>` with `- [ ]` checkboxes inside task bodies only. Keep tasks vertical and independently verifiable.
- Paths and internal mechanisms in a task are suggestions by default; state explicitly when a path or mechanism is binding. Acceptance criteria, testing rules, and verification commands are binding.
- Express acceptance criteria as concrete, observable behaviors (happy, edge, and failure/negative paths) verified through supported interfaces. Tests must observe the real contract and fail if the behavior breaks—do not mandate test-first order.
- Include a documentation and `AGENTS.md` check (update affected docs when behavior, commands, config, or contracts change, or note why none apply).

### Post-publication validation
Keep execution and independent `/verify` checks runnable before publication. Put checks that require a published PR, merge, or rollout under `## Post-publication validation` as plain bullets (never checkboxes—the runner counts unchecked boxes as execution work). For each gate, name the first action it blocks and require evidence before that action, along with its owner, trigger, and expected evidence. If a gate must block an automated stage, resolve the ordering conflict before committing instead of deferring it.

## Final review
Review the plan as a skeptical implementer before committing: verify referenced paths/commands/types exist, tasks are ordered safely with no placeholders or contradictions, stage order has no pre-publication check depending on publication/merge/rollout, and scope stays within the agreed slice.

## Learning candidates
When `/systematic-review` findings or reviewer feedback disprove an initial approach and change the design or plan, record a learning candidate in the plan with `learning-candidates`.

## Handoff
Use one exact command per standalone `md` fenced block. Quote paths with spaces. Keep prose outside.

- After committing a durable plan, report its absolute path and offer `/systematic-review <absolute-path-to-plan.md>` (for Medium/Large plans) or `/execute <absolute-path-to-plan.md>` / `/stage-runner <absolute-path-to-plan.md>` (for Small/direct plans).
- For a chat-only plan, offer to implement or write `plan.md` without a command.
