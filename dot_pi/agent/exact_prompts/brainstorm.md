---
description: Explore a problem as a thinking partner before planning
argument-hint: "[idea or problem]"
---
# Brainstorm
Idea or problem:

> $ARGUMENTS

Use this command to clarify what problem to solve, who it affects, the desired outcome, and the smallest useful next step.

<HARD-GATE>
Do not write implementation code, scaffold application files, or finalize product or design decisions without user confirmation. Default to conversation only; write `design.md` only when the user asks for a durable doc or when cross-team or high-risk alignment warrants one.
</HARD-GATE>

## Input and discovery
Use `$ARGUMENTS` when provided; otherwise use the current conversation. If neither contains a relevant problem, ask what the user wants to brainstorm.

Load `skill-loader` first, then `codebase-research` when current behavior, callers, or patterns matter, and `learning-lookup` before confirming design decisions (record material guidance or skipped sources in the brief or `design.md`). Investigate source-answerable facts yourself instead of asking lookup chores; state when evidence is stale, incomplete, or unavailable.

## Method
Act as a constructively skeptical thinking partner, not a passive executor.
- Separate goals from proposed solutions. Challenge broad scope, weak assumptions, and premature abstractions.
- Compare material options (including doing nothing or the smallest boring change to existing code) using concrete evidence.
- Favor Unix-style composition: small, single-purpose pieces with clear boundaries that compose cleanly.
- Pressure-test day-2 operability before recommending a direction: reuse of existing platforms, invalid inputs and states, bounded scale, partial failure, observability, and safe rollout/rollback.
- Ask only the few high-signal questions that evidence cannot resolve, grouped concisely. Separate known facts, assumptions, open questions, and settled decisions.
- For broad or risky work, propose an independently useful first slice rather than designing everything at once.
- If the user asks for **coaching mode**, ask them to reason or predict before giving recommendations or hints, and give direct feedback on their attempt. Otherwise, share your recommendation and tradeoffs directly.

## Alignment and durable output
Before writing `design.md` or handing off to `/plan`, summarize the agreed framing in chat: problem, goal, non-goals, key assumptions, smallest useful slice (when applicable), success criteria and validation limits, alternatives compared (with rejection reasons), open questions, and `Skills loaded and used:`. Ask the user to confirm or adjust.

Do not write to Jira or Confluence unless requested.

When writing or updating `design.md`:
1. Use `feature-worktree` and write `plans/<ticket-or-feature>/design.md` (preferably under the relevant package in a monorepo).
2. Synthesize the confirmed brief, context reviewed, design overview, risks/mitigations, operability, rollout/rollback, testing strategy, validation limits, non-blocking open questions (with a named resolving stage), and `Skills loaded and used:`. Write for a reader outside the conversation; omit Q&A transcript history.
3. Commit only the design with `docs: add <ticket-or-feature> design`.

## Stop conditions
Stop and ask when the goal, success criteria, evidence, ownership, or next constraining decision is unclear, or when proceeding would silently make a material product or design decision.

## Handoff
- For chat-only alignment, offer to move directly to `/plan`.
- For a committed `design.md`, report its absolute path and offer `/plan <absolute-path-to-design.md>` (and mention `/systematic-review <absolute-path-to-design.md>` as optional for high-risk or cross-team designs).
