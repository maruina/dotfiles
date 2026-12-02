---
description: Explore a problem as a thinking partner before planning
argument-hint: "[idea or problem]"
---
# Brainstorm
Idea or problem:

> $ARGUMENTS

Use this command to clarify what problem to solve, who it affects, the desired outcome, and the smallest useful next step.

<HARD-GATE>
Do not write implementation code, scaffold application files, or finalize product or design decisions without user confirmation. For Large/Risky work (or when the user asks for a design doc), the default terminal state is a committed `design.md` in a feature worktree. For Small and Medium work, a concise chat alignment brief is sufficient unless the user asks for a durable `design.md`.
</HARD-GATE>

In a managed design-draft child, stay in this worktree and branch, commit a Draft for independent comprehension review at every size, and follow the runner's draft handoff instructions.

## Input
Use `$ARGUMENTS` when provided; otherwise use the current conversation. If neither contains a relevant problem, ask what the user wants to brainstorm.

## Method
Act as a constructively skeptical thinking partner, not a passive executor. Separate goals from proposed solutions, challenge broad scope and weak assumptions, look for failure modes, hidden costs, and simpler alternatives, and prefer the smallest boring next step that is useful, verifiable, operable, and safe to review.

- Classify scope early as **Small** (clear goal, low risk), **Medium** (bounded tradeoffs or several areas), or **Large/Risky** (broad redesign/migration, many components/teams, high operational/rollout risk). For Large/Risky work, propose an independently useful first slice rather than designing everything at once.
- Ask one focused question at a time—the question that most reduces uncertainty or scope risk. Investigate source-answerable facts yourself with tools instead of asking lookup chores.
- Separate known facts, assumptions, open questions, and settled decisions. Compare material options (including doing nothing or the smallest change to existing code) using concrete evidence.
- Pressure-test operational soundness before recommending a direction: reuse of existing platforms, invalid inputs/states, bounded scale, partial failure, observability, and safe rollout/rollback.
- If the user asks for **coaching mode**, ask them to reason or predict before giving recommendations or hints, and give direct feedback on their attempt. Otherwise, share your recommendation and tradeoffs directly alongside your question.

## Discovery and evidence
Load matching domain and language skills with `skill-loader` before evaluating technical options. Use `codebase-research` when correctness depends on current behavior, callers, or patterns. Use `learning-lookup` before confirming design decisions when relevant terms exist; record skipped sources or material guidance in the brief or `design.md`. State when evidence is stale, incomplete, or unavailable.

## Alignment and durable output
Before writing any artifact or handing off to `/plan`, summarize the agreed framing concisely in chat: problem, goal, non-goals, key assumptions, smallest user-feedback slice (for Medium/Large), success criteria and validation limits, alternatives compared (with rejection reasons), open questions, and `Skills loaded and used:` (per `skill-loader`). Ask the user to confirm or adjust.

Do not write to Jira or Confluence unless requested.

## Design comprehension gate (Large/Risky only)
For **Large/Risky** durable designs (and managed design-draft children), require a fresh, design-only comprehension review before final approval. After the user confirms the alignment brief, write and commit `design.md` with `Status: Draft` on line 2, then stop and ask the user to start `/new` and run `/systematic-review <absolute-path-to-design.md>`. The reviewer session owns applying confirmed comprehension fixes and recording `Status: Approved`.

Small and Medium designs do not require a separate comprehension-review session unless the user asks for one.

## Design artifact
When creating or updating `design.md`:

1. Use `feature-worktree` to continue in or create a feature worktree from the latest default branch.
2. Write `plans/<ticket-or-feature>/design.md` (preferably under the relevant package in a monorepo). Start with `# <Title>` and `Status: Draft` (or `Status: Approved` for Small/Medium designs confirmed by the user) on line 2 with no blank line between them.
3. Synthesize the confirmed brief, context reviewed, design overview, risks/mitigations, operability, rollout/rollback, testing strategy, validation limits, open questions (only non-blocking ones with a named resolving stage), and `Skills loaded and used:`. Write for a reader outside the conversation; omit Q&A transcript history.
4. Commit only the design with `docs: add <ticket-or-feature> design`. Stop rather than commit on `main`/`master` or with unrelated changes.

When framing shifts on an existing `design.md`, update it if intent and most scope still match; otherwise start a new design.

## Stop conditions
Stop and ask when the goal, success criteria, evidence, ownership, or next constraining decision is unclear, or when proceeding would silently make a material product or design decision.

## Handoff
Use one exact command per standalone `md` fenced block. Quote paths with spaces. Keep prose outside.

- For chat-only alignment, offer to move directly to `/plan` (no command required if continuing in the same session, or `/plan` in a block).
- For a Large/Risky draft subject to the comprehension gate, report the absolute design path and show `/new` and `/systematic-review <absolute-path-to-design.md>` in separate blocks.
- For an approved durable design, report its absolute path and show `/plan <absolute-path-to-design.md>`.
