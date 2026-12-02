---
description: Optional pass to simplify recently changed code without altering behavior
argument-hint: "[<plan-path | pr-url | worktree-path | file-path>] [--implemented-by <exec-id>] [--base <ref>] [--task <quoted-original-request>]"
---
# Simplify
Target:

> $ARGUMENTS

Simplify recently changed code for clarity and maintainability while preserving behavior exactly. This pass runs automatically in `/stage-runner` and is optional in manual workflows.

<HARD-GATE>
Do not change behavior. Existing tests must pass before and after; run the focused tests for the touched code first, and again after simplifying. If no tests cover the touched code, make no edits and report unchanged (in `/stage-runner`, submit `success` unchanged) rather than guessing at behavior. Do not add features, abstractions, or configurability. Do not start on `main` or `master` without explicit user consent.
</HARD-GATE>

## Stage runner
For a `/stage-runner` attempt, submit the private JSON handoff outside Git via `submit_stage_handoff`. Do not push, publish, apply, or create a PR. Skip `resolve-worktree`, `feature-worktree`, and manual baseline/blob shell checks because `stage-runner` locks the canonical worktree and enforces those invariants deterministically; use the pinned plan for requirements and the current plan as the progress ledger. Treat every stop-and-ask rule below as a `blocked` handoff (`blocker`: `step`, `reason`, `evidence`, `nextAction`), never prose-only. Require a clean candidate worktree at stage start.

## Target and metadata
Strip `--implemented-by`, `--task`, and `--base` before target resolution (everything after `--task` is literal text). Resolve the first positional target with `resolve-worktree` (`$GLOB = **/plans/*/plan.md` for plans, no glob for files/directories) or `feature-worktree` for PR URLs, and switch to its worktree before editing. With no target, review current changes or the branch diff.

Load applicable skills via `skill-loader` (and `codebase-research` for unfamiliar code).

## Review and simplify
Read changed code and relevant tests in bounded sections, then inspect:
1. **Production code:** remove redundant checks that re-verify established invariants, dead branches, unnecessary wrappers, repeated parsing/work, or test-only production hooks. Reuse existing helpers and clear ownership boundaries.
2. **Tests:** remove genuinely redundant cases or slow wall-clock sleeps/polls while preserving every distinct contract and interaction case.

Make a change only when it materially reduces concepts, branches, duplication, or indirection without harming error messages, debugging, or maintainability. Skip cosmetic edits; if no material simplification exists, leave the code unchanged.

## Commit
If the worktree started clean and code changed, rerun tests, stage only files changed here, and commit locally with a `refactor:` Conventional Commit message (adding a short plan ledger note if plan-backed, and a learning candidate via `learning-candidates` if a materially simpler path was missed). Do not push. If the worktree started dirty or nothing changed, do not commit.

## Handoff
Summarize the diff, tests before/after, items left alone, commit hash (or why unchanged), and `Skills loaded and used:` (per `skill-loader`).

For a `/stage-runner` attempt, submit the handoff via `submit_stage_handoff` even when unchanged.

For manual runs, report all `--implemented-by` IDs and the current model ID from `## Current Model`, then emit the `/verify` command in a standalone `md` fenced block (noting to switch models with `/model` and run `/new`):
- `/verify <absolute-plan-path> --implemented-by <exec-id> --simplified-by <simp-id>` (repeat `--implemented-by` for every writer)
- `/verify --implemented-by <exec-id> --simplified-by <simp-id> --task '<quoted-original-request>'` (escape `'` as `\'`)
