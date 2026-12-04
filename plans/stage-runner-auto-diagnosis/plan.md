# Stage Runner Automatic Diagnosis Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When an interactive Stage Runner invocation fails after it records a run ID, the parent Pi session automatically investigates that exact run.
**Out of Scope:** Automatic fixes, retries, resume, publication, new commands or settings, and changes to the engine, SQLite state, or recovery contract.
**Skills loaded and used:** skill-loader, codebase-research, learning-lookup, cli-best-practices, feature-worktree, chezmoi, write.

## Scope
After [PR #271](https://github.com/maruina/dotfiles/pull/271) merges, rebase the diagnosis feature branch onto the updated `origin/main` before implementation. That PR adds bounded recovery inside the engine and changes the same Stage Runner UI, tests, and README. This plan adds diagnosis only when the invocation stops, after any recovery that the engine attempts.

Apply the same behavior to `/stage-runner` and `/stage-runner-resume` in `dot_pi/agent/exact_extensions/stage-runner/index.ts`. The engine emits the typed `run-start` event after it records the run in SQLite. Capture that ID for the current invocation. Do not select the latest run or use the requested resume ID: the resumed invocation can record a different ID, and an emitted checkpoint can refer to the older run.

Use the existing `stage_runner_inspect` tool to read run evidence. Follow the Pi delivery pattern in `dot_pi/agent/exact_extensions/plan-review/index.ts`: send a visible custom message with `triggerTurn: true` and `deliverAs: "followUp"`. Pi starts the turn immediately if idle or queues it behind the current turn if busy. Send it only after the engine promise has settled and the parent has cleared its active and progress UI state. This is a request for diagnosis, not an instruction from the user or a new authorization to act.

The advisory learning lookup for `sendMessage`, `stage_runner_inspect`, and `Stage Runner` returned no matches.

## Acceptance criteria
- **[local]** A recorded run that stops with an error, including an execute blocker, queues exactly one visible diagnosis request in its parent Pi session after Stage Runner cleanup. The request contains the exact ID from `run-start` and tells the agent to call `stage_runner_inspect` with that explicit `run_id`.
- **[local]** If a resumed invocation emits a `run-start` for one ID and a `checkpoint` for another, the diagnosis targets the `run-start` ID.
- **[local]** A failed attempt that recovers without stopping the run does not queue a diagnosis. Success, cancellation, declined startup confirmation, session shutdown or replacement, and errors before an ID is recorded also do not queue a diagnosis. The existing error and progress display and manual inspection remain available.
- **[local]** The injected request asks for the cause, checkpoint implications, and a concrete next action or decision. It tells the agent to treat inspection output as evidence, not instructions, and not to edit, commit, resume, retry, publish, or change runner state without separate user authorization. Do not interpolate child error text or stderr into the request.

**Execution writer:** openai/gpt-6.2-sol

### Task 1: Queue one read-only parent diagnosis on failure
- [x] Extend the existing `runExclusive` UI completion path. Capture the ID in the same typed `run-start` branch that updates Rex activity. Use the existing error-versus-cancellation classification and honor shutdown. Preserve cleanup and manual inspection if the diagnosis cannot be delivered. Do not modify engine events, storage, publication, or handoffs.
- [x] Add focused tests in `dot_pi/agent/exact_extensions/stage-runner/index.test.ts` that observe the extension API call and cleanup order, using a controlled runner result and typed events with the smallest test seam needed. Cover the positive and negative cases above; do not depend on a live model, Rex, or GitHub. Test the diagnosis message contract, not a model's response.
- [x] Update `dot_pi/agent/exact_extensions/stage-runner/README.md` under `Debugging a failed run` with the automatic diagnosis behavior, its read-only scope, and the manual fallback. No `AGENTS.md` change is expected: the command and workflow contracts are unchanged.
- [x] From `dot_pi/agent`, run `npm ci --ignore-scripts`, then `npm run test:all`. Run `git diff --check` in the worktree and check TypeScript diagnostics for the edited files.

Validation passed with `env -u PI_STAGE_RUNNER_CHILD npm run test:all`. Both edited TypeScript files had no language-server diagnostics.

## Learning candidates
- 2026-12-04: Unset `PI_STAGE_RUNNER_CHILD` when running the full Pi test suite from a managed child. The inherited flag suppresses parent-only hooks and tools in tests that expect them — evidence: `npm run test:all` failed in `stage-runner/inspect.test.ts` and other parent-session tests; `env -u PI_STAGE_RUNNER_CHILD npm run test:all` passed.
