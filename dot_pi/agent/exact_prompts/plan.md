---
description: Turn an agreed framing or design into a right-sized implementation plan
argument-hint: "[path-to-design-or-brief.md | task description] [extra instructions]"
---
# Plan
Planning input:

> $ARGUMENTS

Turn agreed framing, a `design.md`, or a clear task request into an executable implementation plan.

<HARD-GATE>
Do not write implementation code, scaffold application files, or change files outside the plan document. Non-trivial work ends with a committed `plan.md` in a feature worktree.

When planning non-trivial work without an upstream design, confirm a brief planning summary with the user before writing and committing `plan.md`, unless the user explicitly asks for one-shot, fast, or chat-only planning.
</HARD-GATE>

## Input and discovery
Use, in order: an explicit artifact or issue, the conversation's agreed framing, or a clear task request. If goals, scope, or success criteria are unclear, ask focused clarifying questions or return to `/brainstorm`; do not invent WHAT.

- Use `resolve-worktree` to locate a supplied path or discover `**/plans/*/design.md` across worktrees when no path or lightweight opt-out is given; fall back to conversation and `$ARGUMENTS` when none resolves.
- Load `skill-loader`, `codebase-research` (when needed), and `learning-lookup` before feasibility decisions; record material guidance or skipped sources in `plan.md` (or chat for chat-only plans).
- Read the full input plus relevant code, tests, build commands, package boundaries, ADRs, and review threads. Investigate discoverable facts yourself; ask the user only for material choices evidence cannot settle, grouped concisely with your recommendation.
- Compare the plan back to any upstream `design.md` on user-visible behavior, dependencies, security, data, cost, and test limits. Surface anything that could change the user's approval.

## Feasibility and planning decisions
- Verify that every required interface, command, tool, or external capability exists in the repository or runtime. When modifying a shared type, schema, config key, or public API, locate every consumer with `rg` or `lsp_find_references` (including tests, fixtures, and generated code) and account for each in the plan.
- Choose the highest deterministic supported interface to test each behavior. Prefer existing test seams and the fewest new seams.
- Right-size the plan: trivial changes can stay in chat; non-trivial work gets a committed `plan.md`, adding slices only when multiple shippable increments are needed.

## Durable plan contract
Use `feature-worktree`, write `plans/<ticket-or-feature>/plan.md` (preferably beside its `design.md` under the relevant package in a monorepo) with repo-relative paths, and commit only the plan with `docs: add <ticket-or-feature> implementation plan` after self-review.

Start every durable plan with:

```md
# [Feature Name] Implementation Plan

> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** [one sentence]
**Out of Scope:** [non-goals and deferred work, or "No explicit exclusions"]
**Skills loaded and used:** [one-line list, or "none"]
```

Include scope, observable acceptance criteria, ordered tasks with checkboxes, documentation/`AGENTS.md` impact, and verification commands. For multi-component or higher-risk work, also include affected components/files, key decisions and rejected alternatives, constraints/risks/observability/rollout-rollback, test strategy and validation limits, and slice grouping.

### Slice grouping and tasks
- Group tasks under `### Slice N: <title>` (positive numbers, starting at Slice 1 for the smallest user-feedback slice) only when the plan needs more than one shippable slice.
- Write tasks as `### Task N: <title>` with `- [ ]` checkboxes inside task bodies only. Keep tasks vertical and independently verifiable.
- Paths and internal mechanisms in a task are suggestions by default; state explicitly when a path or mechanism is binding. Acceptance criteria, testing rules, and verification commands are binding.
- Map every acceptance criterion to a concrete check and steer critical areas (public API, security, schema migrations, shared libraries, new dependencies, rollout/rollback) without over-constraining internal implementation. Express multi-branch rules as concise contracts or state tables rather than dense inline prose, and delete legacy/stub paths when replacing them instead of maintaining two models.
- Express acceptance criteria as concrete, observable behaviors (happy, edge, and failure/negative paths) verified through supported interfaces, and tag each criterion by verification tier (`local`, `test-drive/staging`, or `production`). Tests must observe the real contract and fail if the behavior breaks; do not mandate test-first order.
- Include a documentation and `AGENTS.md` check (update affected docs when behavior, commands, config, or contracts change, or note why none apply).

### Post-publication validation
Keep execution and independent `/verify` checks runnable before publication. Put checks that require a published PR, merge, or rollout under `## Post-publication validation` as plain bullets (never checkboxes—the runner counts unchecked boxes as execution work). For each gate, name the first action it blocks and require evidence before that action, along with its owner, trigger, and expected evidence. If a gate must block an automated stage, resolve the ordering conflict before committing instead of deferring it.

## Final review
Review the plan as a skeptical implementer before committing: verify referenced paths/commands/types exist, tasks are ordered safely with no placeholders or contradictions, stage order has no pre-publication check depending on publication/merge/rollout, and scope stays within the agreed slice.

## Learning candidates
When `/systematic-review` findings or reviewer feedback disprove an initial approach and change the design or plan, record a learning candidate in the plan with `learning-candidates`.

## Handoff
- After committing a durable plan, report its absolute path and offer `/plan-review <absolute-path-to-plan.md>` (for non-trivial plans) or `/execute <absolute-path-to-plan.md>` / `/stage-runner <absolute-path-to-plan.md>` (for direct plans). `/plan-review` runs an independent headless `/systematic-review` and returns Critical and High findings to this session; use `/systematic-review` directly for a manual, code, PR, or design review.
- For a chat-only plan, offer to implement or write `plan.md`.
