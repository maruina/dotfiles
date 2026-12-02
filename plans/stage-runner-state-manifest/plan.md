# Stage Runner Atomic State Manifest and Multi-Phase Resume Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist an atomic `0o600` `state.json` run manifest on every stage transition so `/stage-runner-resume` can resume cleanly at `execute`, `simplify`, or `verify` as a validated pointer over existing evidence, while preserving backward compatibility with legacy run bundles.
**Smallest user-feedback slice:** Slice 1 introduces the `_state.ts` leaf module (`RunState`, `ResumableStage`, `writeRunState`, `readRunState`), writes `state.json` atomically from `supervise()` on every lifecycle transition, and verifies the final `state.json` in an integration test.
**Out of Scope:** Appending structured NDJSON `events.jsonl` or embedding `runId`/recovery pane `block_id` into OSC 7501 events (implemented in the next PR). Resuming after `verify` is accepted, during/after publication, or after an uncertain stop (once published, `/arp-review` or manual settlement handles follow-up). Removing legacy `run.json`/`accepted.json`/`completed` files (kept as the verified evidence layer).
**Architecture:** Add a new leaf module `dot_pi/agent/exact_extensions/stage-runner/_state.ts` (importing only from `_lock.ts` and `../_shared/fs.ts`, preserving the cycle-free import graph). `supervise()` writes `state.json` atomically via `writeAtomicJson(..., { mode: 0o600, trailingNewline: true })` on every transition. `state.json` acts as a validated pointer, not an independent authority: `readCheckpoint()` still validates `run.json`, `startup.json`/`resumedFrom`, and `<stage>-N/accepted.json`, verifying they agree with `state.json`, and falls back to legacy directory scanning only when `state.json` is absent.
**Tech Stack:** TypeScript (Node.js ESM), Node `node:test`, `../_shared/fs.ts` (`writeAtomicJson`), Git CLI, chezmoi.

---

## Skills loaded and used
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Required before planning | Selected matching skills and structured provenance |
| `chezmoi` | `skill-loader` | Affected files live under `dot_pi/agent/` in the chezmoi source tree | Applied chezmoi `_`-prefixed module naming and explicit-target `chezmoi diff` checks |
| `feature-worktree` | `prompt-required` | Required before writing `plan.md` | Created `maruina/stage-runner-state-manifest` from `origin/main` via Worktrunk |
| `write` | `skill-loader` | Drafting durable Markdown plan | Applied direct, concrete prose and exact symbol/file naming |

### Execution
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Required before execution | Selected skills for the slice and recorded their use. |
| `chezmoi` | `skill-loader` | Changed managed Pi source files | Kept edits in the source worktree and previewed the five explicit targets without applying them. |
| `codebase-research` | `skill-loader` | Changed stage transitions and private evidence | Traced `supervise()`, lock ownership, evidence checks, and checkpoint readers before editing. |
| `write` | `skill-loader` | Updated the plan ledger and terminal messages | Kept terminal summaries short and directed operators to the evidence without copying child errors into `state.json`. |
| `learning-candidates` | `prompt-required` | Managed-child test environment changed test behavior | Recorded the test environment requirement for later review. |
| `cli-best-practices` | `skill-loader` | Changed the resume command | Kept its flags and output format and checked verifier independence before publication consent. |
| `diataxis` | `skill-loader` | Changed operator documentation | Kept the resume procedure separate from the evidence and module reference. |

## Implementation Contract
### Components Affected
| Component | Files | Responsibility | Verification |
|---|---|---|---|
| Atomic state manifest leaf module | `dot_pi/agent/exact_extensions/stage-runner/_state.ts` (new), `dot_pi/agent/exact_extensions/stage-runner/_state.test.ts` (new) | Define `RunState` (`schemaVersion: 1`), `ResumableStage`, `StateStatus`, `writeRunState(dir, state)`, `readRunState(dir)`, `writeVerdictMarker(root, head)`, and `hasVerdictMarker(root, head)` with strict schema/OID/permission validation | `npm test` + `npm run typecheck` |
| Runner state persistence & multi-phase resume | `dot_pi/agent/exact_extensions/stage-runner/_lock.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts` | Expose `isUncertain()` from `acquireRun()` in `_lock.ts`; write `state.json` on every transition in `supervise()`; validate `state.json` as a pointer over `run.json`, `startup.json`/`resumedFrom`, and `<stage>-N/accepted.json` in `readCheckpoint()` (fallback to legacy scan only when absent); support resuming at `execute`, `simplify`, or `verify` with accurate writer/`simplifiedBy` provenance and `acceptedStage` finally tracking | `npm run test:all` |
| Documentation | `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md` | Document `state.json`, `_state.ts` in Module reference, and multi-phase `/stage-runner-resume` (`execute`, `simplify`, `verify`) | `npm test` + explicit `chezmoi diff` |

### Key Decisions
- **User-approved scope (source of truth, 2026-12-02):** In this session the user explicitly approved implementing the 3-PR sequence autonomously: (1) model selection CLI flags (merged in `#247`), (2) atomic `state.json` manifest + multi-phase resume (`execute`, `simplify`, `verify`), and (3) structured event supervision.
- **`state.json` is a validated pointer, not an independent authority:** `readCheckpoint()` always validates `run.json`, `startup.json`/`resumedFrom`, live Git invariants, and the pointed `<stage>-N/accepted.json` (which must agree with `state.json`'s `currentHead`, `writers`, and `simplifiedBy` when `nextStage === "verify"`). Legacy bundles without `state.json` fall back to directory scanning (`nextStage: "execute"`).
- **No verifier-shopping after any verify verdict or recovery (2026-12-02, operator-approved autonomous implementation):** Resuming at `verify` is allowed only when `verify` was canceled by `signal` before writing `handoff.json` and before entering fresh recovery (a crashed verifier that enters recovery is deliberately non-resumable; canceling a live verify before `handoff.json` is written or manually running `git reset --hard` to an earlier commit are accepted operator-controlled limits). Whenever `verify-N/handoff.json` exists in `verify`'s inner `finally` (evaluated BEFORE the Git snapshot check can throw), at the start of fresh `recoverStage()` (after `signal.throwIfAborted()` and BEFORE the `pending || !snapshotChecked || verifies === 3` fail-fast check and before opening the Recovery pane), or when `verify` is accepted / `publish-start` begins, `supervise()` sets `nextStage: null` in the current run's `state.json` AND writes a root-level private `0o600` commit marker `path.join(root, "verdict-" + head)` via `writeAtomicJson`. `readCheckpoint()` refuses any `simplify` or `verify` resume when `hasVerdictMarker(root, head)` returns `true` (any `lstat` hit at `verdict-<head>`, whether file, symlink, or directory, fails closed). Add a `deliberate:` comment on `writeVerdictMarker()` noting that root markers are not pruned by `prune()` (small fixed-size files per verified commit; upgrade path: prune markers with no matching retained run if count ever matters). On invalidation write failure ONLY, `supervise()` appends the write error to any primary/snapshot error and fails closed without starting fresh recovery or publication; when the write succeeds, normal `BLOCKED` → fresh recovery flow continues unchanged. Additionally, `readCheckpoint()` refuses any `state.json` with `acceptedAttempt: null`. (Tasks 2 and 3 land together in Slice 2 before any checkpoint or publication, so the intermediate commit between Task 2 and Task 3 is accepted.)
- **`state.json` schema (`schemaVersion: 1`):**

| Field | Type | Constraints |
|---|---|---|
| `schemaVersion` | `1` | Exact literal `1` |
| `runId` | `string` | Matches `runIdPattern` |
| `status` | `"running" \| "completed" \| "stopped" \| "uncertain"` | Allowed enum only |
| `phase` | `"init" \| "startup" \| "execute" \| "simplify" \| "verify" \| "recovery" \| "publish" \| "review" \| "fix"` | Allowed enum only |
| `nextStage` | `"execute" \| "simplify" \| "verify" \| null` | `null` once `verify` is accepted, publication starts, or run is completed/uncertain |
| `acceptedAttempt` | `string \| null` | e.g. `"execute-2"` or `"simplify-3"`, matching `/^(?:execute\|simplify)-[1-9]\d{0,5}$/`, or `null` |
| `plan` | `string` | Absolute repo plan path ending in `/plans/<name>/plan.md` |
| `cwd` | `string` | Canonical worktree path |
| `branch` | `string` | Non-empty feature branch name |
| `base` | `string` | Valid OID (`objectId`) |
| `blob` | `string` | Valid OID (`objectId`) |
| `originalHead` | `string` | Valid OID (`objectId`) |
| `pinnedBase` | `string` (optional) | Valid OID when present |
| `currentHead` | `string` | Valid OID (`objectId`) |
| `writers` | `string[]` | 0..128 provider-qualified IDs |
| `simplifiedBy` | `string` (optional) | Provider-qualified ID; required when `nextStage === "verify"` |
| `verifies` | `number` | Non-negative safe integer |
| `published` | `{ url: string; number: number; head: string }` (optional) | Set once PR head is confirmed |
| `reviewedHeads` | `number` | Non-negative safe integer |
| `resumedFrom` | `string` (optional) | Matches `runIdPattern` |
| `updatedAt` | `string` | ISO-8601 timestamp |
| `outcome` | `string` (optional) | Terminal summary |

- **State transition table:**

| Event (exact code hook) | `status` | `phase` | `nextStage` | Fields updated |
|---|---|---|---|---|
| `after-run-json` (right after `privateFile("run.json")` in `supervise()`; no `state.json` if preflight/confirm fails) | `"running"` | `"init"` | `resume?.checkpoint.nextStage ?? "execute"` | Initial metadata, `writers`, `simplifiedBy`, `acceptedAttempt: null` |
| `startup-rebase` (after `runStartupRebase()` returns `rebased`) | `"running"` | `"startup"` | `"execute"` | `base = rebased`, `currentHead = rebased` |
| `phase-change` (inside `phase()` helper after `state.json` is initialized) | `"running"` | `<phase>` | unchanged | `phase`, `updatedAt` |
| `execute-accepted` (tasks remain; order: `accepted.json` → `state.json` → active `readCheckpoint` → `resume-checkpoint`) | `"running"` | `"execute"` | `"execute"` | `currentHead = head`, `writers`, `acceptedAttempt = "execute-N"` |
| `execute-accepted` (all tasks done; order: `accepted.json` → `state.json` → active `readCheckpoint` → `resume-checkpoint`) | `"running"` | `"execute"` | `"simplify"` | `currentHead = head`, `writers`, `acceptedAttempt = "execute-N"` |
| `simplify-accepted` (order: `accepted.json` → `state.json` → active `readCheckpoint` → `resume-checkpoint`) | `"running"` | `"simplify"` | `"verify"` | `currentHead = head`, `writers`, `simplifiedBy = id(o.models.simplify)`, `acceptedAttempt = "simplify-N"` |
| `verify-handoff-present` (in `verify` inner `finally`, BEFORE the Git snapshot check can throw, if `verify-N/handoff.json` exists) | `"running"` | `"verify"` | `null` | `nextStage = null` in current `state.json` and root-level `verdict-<prev>` marker (Task 3); on write failure ONLY, append write error to the snapshot/primary error and fail closed without entering recovery (otherwise continue to normal recovery) |
| `verify-recovery-start` (at the start of fresh `recoverStage()`, after `signal.throwIfAborted()` and BEFORE `pending \|\| !snapshotChecked \|\| verifies === 3` fail-fast check and before opening Recovery) | `"running"` | `"recovery"` | `null` | `nextStage = null` in current `state.json` and root-level `verdict-<prev>` marker (Task 3); fails closed without starting recovery if write fails |
| `verify-recovery-done` (after fresh verify recovery writes `verify-N/recovered.json`) | `"running"` | `"recovery"` | `null` | `writers`, `currentHead = head` |
| `verify-accepted` / `publish-start` (after `verify-N/accepted.json`, before `publication.publish()`) | `"running"` | `"publish"` | `null` | `currentHead = prev`, `nextStage = null` in current `state.json` and root-level `verdict-<head>` marker (Task 3); sets `acceptedStage = true` |
| `published` (after `published` marker written) | `"running"` | `"publish"` | `null` | `published = { url, number, head }`, `reviewedHeads` |
| `complete` (at `supervise()`'s success-path `complete(...)` call, not inside `failure()`) | `"completed"` | unchanged | `null` | `status = "completed"`, `nextStage = null`, `outcome` |
| `catch-stop` (in `supervise()` `catch` after `failure()`, BEFORE `finally` calls `inspectResume()`; skipped if `state.json` was never initialized) | `isUncertain() ? "uncertain" : "stopped"` | unchanged | `isUncertain() ? null : state.nextStage` | `status`, `nextStage`, `outcome` (covers both `markUncertain()` and `owner(state)` via `acquireRun().isUncertain()`; any write error is appended to `primary.message`) |

- **Writer and simplifier provenance on resume (2026-12-02):**
  - In `supervise()`, add `id(o.models.execute)` to `writers` only when starting at `nextStage === "execute"`; when resuming at `simplify` or `verify`, preserve only `resume.checkpoint.writers` (plus any new recovery writers if recovery runs).
  - In `supervise()`, for every resume stage, reject `id(o.models.execute) === id(o.models.verify)` (because fresh verify recovery runs `o.models.execute` at `_runner.ts:466`). For non-`verify` stages (`execute` and `simplify`), also reject `id(o.models.simplify) === id(o.models.verify)`. When resuming at `verify`, check verifier independence against `resume.checkpoint.simplifiedBy` (not the unused `o.models.simplify`) and pass `--simplified-by` using `resume.checkpoint.simplifiedBy`.
  - In `index.ts`, `chooseStageModels(ctx, signal, overrides, writers, resumeStage?: ResumableStage)` keeps `execute` in `excluded` for every resume stage (as the verify-recovery writer), includes `simplify` in `excluded` only when `resumeStage !== "verify"`, and `runPlanCommand` accepts `savedContext: () => { writers: string[]; nextStage?: ResumableStage }` where `handleResumeCommand` supplies `writers: [...checkpoint.writers, ...(checkpoint.simplifiedBy ? [checkpoint.simplifiedBy] : [])]` and `nextStage: checkpoint.nextStage`.
- **Leaf import order:** `_state.ts` imports only from `_lock.ts` and `../_shared/fs.ts` (zero imports from `_child.ts`, `_plan.ts`, `_arp.ts`, or `_runner.ts`).

### Implementation Constraints
- Edit only chezmoi source files under `dot_pi/agent/`.
- Zero circular imports among `dot_pi/agent/exact_extensions/stage-runner/*.ts` (enforced by the static cycle test in `_runner.test.ts`).
- `state.json` must be written atomically with mode `0o600` (`writeAtomicJson`) and read through `evidence()` (`O_NOFOLLOW`, `O_NONBLOCK`, `uid === getuid()`, `!(mode & 0o077)`, `<= 64 KiB`).
- Run `npm ci --ignore-scripts` in `dot_pi/agent/` before running tests; keep `dot_pi/agent/node_modules` installed until independent `/verify` completes.

### Security and Observability Requirements
- `state.json` lives inside the private `0o700` run directory with mode `0o600` and never stores tokens or credentials.
- Every `readCheckpoint()` check verifies `run.json`, `startup.json`/`resumedFrom`, the pointed `<stage>-N/accepted.json`, and live Git invariants (`assertCleanBranch`, `HEAD === state.currentHead`, `base:rel === blob`, `ancestor(base, head)`).

### Failure Modes to Handle
- **Corrupt, oversized, or non-private `state.json`:** `readRunState()` throws a clear validation error rather than silently falling back to legacy directory scanning (fallback happens only when `state.json` is absent).
- **Resuming after any verify handoff, verify recovery, publish-start, completion, or uncertain stop:** Every invalidation hook (`verify-handoff-present` BEFORE the snapshot check can throw in `verify`'s inner `finally`, `verify-recovery-start` BEFORE the fail-fast check, and `verify-accepted`/`publish-start`) sets `nextStage: null` in the current run and writes a root-level `0o600` `verdict-<prev>` marker, failing closed without starting recovery or publication (and appending any write error to the snapshot/primary error) if the write fails. `readCheckpoint()` refuses `simplify` or `verify` resume whenever `verdict-<head>` exists, as well as `acceptedAttempt: null`, `nextStage: null`, or mismatched `nextStage`/`acceptedAttempt` kinds, preventing verifier-shopping across ancestor or sibling runs.
- **State write error in `catch-stop` or uninitialized `state.json`:** Skip writing `state.json` in `catch` when `state.json` was never initialized (e.g. declined confirmation or preflight failure). If writing `state.json` throws inside `catch`, append the write error to `primary.message` without masking the primary error.
- **Resuming at `simplify` or `verify` when plan checkboxes remain unchecked:** `readCheckpoint()` rejects because all execution tasks must be complete before `simplify` or `verify`.
- **Resuming at `simplify`, accepting `simplify`, and then stopping in `verify` before `handoff.json` is written (signal abort):** `supervise()`'s `finally` block tracks `acceptedStage` (true when any `execute`, `simplify`, or `verify` stage was accepted in this run) so it emits `resume-checkpoint` for the new run's `verify` checkpoint instead of checking the superseded source run, and after `verify` is accepted it never falls back to the source run.
- **Resuming at `verify` when `--simplify` equals `--verify` (unused) vs when `--execute` or `simplifiedBy` equals `--verify` (dependent):** Unused `--simplify` is allowed; matching `--execute` (verify-recovery writer) or `simplifiedBy` is rejected.

### Rollout and Rollback
- **Owner:** `@maruina`
- **Rollout:** Run `npm run test:all`, verify explicit `chezmoi diff`, apply reviewed targets, restart Pi, run `/stage-runner-doctor`.
- **Rollback:** Revert the PR commit on `main`, reapply explicit targets, and restart Pi. `_state.ts` is `_`-prefixed so an orphaned copy in `~/.pi/agent/extensions/stage-runner/` is inert if left behind.

### Test Strategy
- **Unit seam (`npm test`):** `_state.test.ts` (new) tests `writeRunState()`/`readRunState()` (round-trip, `0o600` mode, absent returns `undefined`, corrupt/invalid schema/bad OID/invalid `nextStage`/non-private mode throws) and `writeVerdictMarker()`/`hasVerdictMarker()`; `_runner.test.ts` runs the static cycle-free import graph check; `_index.test.ts` verifies `chooseStageModels(ctx, signal, overrides, writers, resumeStage)` excludes `execute` (recovery writer) and `simplifiedBy` on `resumeStage === "verify"` while allowing unused `--simplify === --verify`.
- **Integration seam (`npm run test:integration`):** `_integration.test.ts` verifies: (1) `state.json` written by a full run (`status: "completed"`, `published`, `writers`, `simplifiedBy`) and on an uncertain stop (`status: "uncertain"`, `nextStage: null`), (2) resuming from `state.json` at `simplify` (with no-commit `simplify`) → aborting `verify` via `signal` emits `resume-checkpoint` for the new run's `verify` checkpoint, (3) resuming at `verify` (preserving `--simplified-by`, not adding unused `execute` to `writers`, and passing verification + publish), (4) `runResume()` rejecting `execute === verify` on `simplify` resume, (5) one integration test per invalidation hook (`verify-handoff-present` including handoff + dirty snapshot → operator cleans tree → resume refused, `verify-recovery-start` with sibling cross-run refusal, and `publish-start`), plus one fail-closed write test (pre-creating a directory at `root/verdict-<head>` so the marker rename fails without interfering with lock release), (6) pointer-path bounded scan allowing unaccepted later attempts of `nextStage` (`execute-2/` with no `accepted.json`, and aborted `verify-N/` with no `handoff.json`/`recovered.json`/`recovery-sessions`) while refusing stray `published`/`draft`/`arp-*`, stage directories past `nextStage`, or newer attempts containing `accepted.json` (exercising `_integration.test.ts:920-958` with both `state.json` present and removed), and (7) pointer cross-check tamper table with `state.json` present.
- **Full gate (`npm run test:all`):** Unit, integration, typecheck, and smoke checks.

### Validation Limits
- Fixture-based integration tests verify Git, Pi child sessions, and `state.json` transitions deterministically, but do not run a live GitHub push or live ARP server (accepted existing limit).

## Acceptance Criteria
### Requirement: Atomic `state.json` run manifest
The system SHALL write a private `0o600` `state.json` (`schemaVersion: 1`) atomically on every lifecycle transition defined in the State Transition Table.

#### Scenario: `state.json` reflects completed run state
- GIVEN an unstarted plan run through `/stage-runner`
- WHEN the run completes through `execute`, `simplify`, `verify`, and `publish`
- THEN `state.json` exists with mode `0o600`, `schemaVersion: 1`, `status: "completed"`, `nextStage: null`, `base`, `currentHead`, `writers`, `simplifiedBy`, `published.url`, and `published.head`

#### Scenario: Negative — corrupt or non-private `state.json` fails closed
- GIVEN a run directory containing a `state.json` with invalid `schemaVersion`, invalid OID, or mode `0o644`
- WHEN `readRunState()` reads it
- THEN it throws an error and does not silently fall back to legacy scanning

### Requirement: Multi-phase `/stage-runner-resume` from `state.json`
The system SHALL support resuming a stopped run from `state.json` (cross-checked against `run.json`, `startup.json`/`resumedFrom`, and `<stage>-N/accepted.json`) at `nextStage: "execute"`, `"simplify"`, or `"verify"` while preserving Git integrity checks, accurate writer/`simplifiedBy` provenance, `acceptedStage` finally tracking, and legacy bundle fallback.

#### Scenario: Resume at `simplify`, abort `verify` via signal, then resume at `verify`
- GIVEN a stopped run whose `state.json` has `nextStage: "simplify"`, `status: "stopped"`, and a clean worktree at `currentHead` with all plan checkboxes checked
- WHEN `runResume()` runs, accepts `simplify`, and is aborted by `signal` during `verify` before a verdict is returned
- THEN `supervise()` emits `resume-checkpoint` pointing to the new run's `verify` checkpoint (with `simplifiedBy` recorded), and a subsequent `runResume()` starts directly at `verify`, passes `--simplified-by` using `simplifiedBy`, excludes `simplifiedBy` and `execute` (recovery writer) from verifier selection (without adding unused `simplify`), and publishes the verified commit

#### Scenario: Negative — resume refuses `BLOCKED` verify (including ancestor runs), verify recovery, tampered pointers, publish-started, completed, uncertain, or unchecked-plan runs
- GIVEN Run B resumes Run A at `verify`, receives a `BLOCKED` verdict, and cancels recovery (OR a `state.json` has `nextStage: null` / `acceptedAttempt: null` / tampered `accepted.json.head` or `simplifiedBy` / `nextStage: "simplify"` with an unchecked `- [ ]` task remaining)
- WHEN `inspectResume()` validates Run A or Run B
- THEN it throws a clear refusal error without modifying the worktree

## Execution Plan
### Slice 1: Atomic `_state.ts` leaf module and state persistence in `supervise()`
### Task 1: Add `_state.ts` and write `state.json` on every transition in `supervise()`
**Execution writer:** openai/gpt-6.2-sol

**Delivers:** Leaf module `_state.ts` (`RunState`, `ResumableStage`, `StateStatus`, `writeRunState`, `readRunState`) with unit tests, wired into `supervise()` per the State Transition Table, and verified by an integration assertion on the final `state.json`.
**Blocked by:** None
**Traces to:** Requirement: Atomic `state.json` run manifest
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_state.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_lock.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [x] Install dependencies in `dot_pi/agent/` with `npm ci --ignore-scripts` if `dot_pi/agent/node_modules` is absent.
- [x] Add failing unit tests in `_state.test.ts` covering `writeRunState()`/`readRunState()` (atomic `0o600` write, round-trip read, absent file returns `undefined`, invalid `schemaVersion`/bad OID/invalid `nextStage`/invalid `status`/non-private mode throws) and failing integration assertions in `_integration.test.ts` checking `state.json` on a completed full run (`status: "completed"`, `nextStage: null`, `writers`, `simplifiedBy`, `published`) and on an uncertain stop (`status: "uncertain"`, `nextStage: null`).
- [x] Expose `isUncertain: () => boolean` from `acquireRun()` in `_lock.ts` (reflecting both `markUncertain()` and `owner(state)`).
- [x] Create `dot_pi/agent/exact_extensions/stage-runner/_state.ts` importing only from `_lock.ts` and `../_shared/fs.ts` (zero cycles) implementing `RunState`, `ResumableStage`, `StateStatus`, `writeRunState()`, and `readRunState()`.
- [x] Wire `supervise()` in `_runner.ts` to persist `state.json` at every hook in the State Transition Table (`after-run-json`, `startup-rebase`, `phase-change`, `execute-accepted`, `simplify-accepted`, `verify-recovery-done`, `verify-accepted`/`publish-start`, `published`, success-path `complete`, and `catch-stop` after `failure()` before `finally`, skipping uninitialized state and appending any write error to `primary.message`), and record `simplifiedBy` in `simplify-N/accepted.json` (keep existing `resume-checkpoint` emission unchanged until Task 2).
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all tests, cycle check, and typecheck to pass.
- [x] Commit with `feat(stage-runner): persist atomic state.json run manifest`.

**Slice 1 evidence:** The focused unit tests failed before `_state.ts` existed. The completed and two retained-lock integration fixtures failed before `supervise()` wrote `state.json`. All passed with the implementation. `README.md` and `dot_pi/agent/AGENTS.md` were inspected; Task 4 updates their operator guidance together with the resume and verdict behavior.

**Test environment:** The first `npm test` run inherited `PI_STAGE_RUNNER_CHILD=1`. Five TUI tests failed because their hooks intentionally return early in managed children. With `PI_STAGE_RUNNER_CHILD` unset only for the test subprocess, `npm test` passed (464 passed, 4 skipped), `npm run test:integration` passed (153 passed), and `npm run typecheck` passed. The tests that verify child behavior set the flag explicitly. The five explicit `chezmoi diff` targets and `git diff --check` also passed. No targets were applied.

### Slice 2: Multi-phase `/stage-runner-resume`, verdict invalidation, docs, and final verification
**Execution writer:** openai/gpt-6.2-sol

### Task 2: Enable multi-phase resume (`execute`, `simplify`, `verify`) from `state.json` with pointer validation, provenance, and legacy fallback
**Delivers:** `readCheckpoint()`, `supervise()`, and `index.ts` resume cleanly from `state.json` (validated against `run.json`, `startup.json`/`resumedFrom`, and `<stage>-N/accepted.json`) at `execute`, `simplify`, or `verify` with accurate writer/`simplifiedBy` provenance, `acceptedStage` finally tracking, and legacy fallback.
**Blocked by:** Task 1
**Traces to:** Requirement: Multi-phase `/stage-runner-resume` from `state.json`
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`

- [x] Add failing integration/unit tests in `_integration.test.ts` and `_index.test.ts` covering: positive pointer-mode resume with an unaccepted later attempt (`execute-2/` with no `accepted.json`, and aborted `verify-N/` with no `handoff.json`/`recovered.json`/`recovery-sessions`); resuming from `state.json` at `simplify` where `simplify` makes no commit (`head === originalHead`) then aborting `verify` via `signal` before `handoff.json` (verifying `resume-checkpoint` points to the new run's `verify` checkpoint); resuming at `verify` (verifying `--simplified-by` uses `simplifiedBy` and unused `execute` is not added to `writers`); `runResume()` rejecting `execute === verify` on `simplify` resume; `chooseStageModels()` in `_index.test.ts` allowing unused `--simplify === --verify` on `resumeStage === "verify"` while rejecting `--execute === --verify` or `simplifiedBy === --verify`; refusing `acceptedAttempt: null` and unchecked tasks at `simplify`; a table-driven tamper test with `state.json` present (`accepted.json.head`, `simplifiedBy`, `state.currentHead`, `state.json` vs `run.json` mismatch, and mismatched `nextStage`/`acceptedAttempt` kind); updating the full-run `To resume:` count assertion (`_integration.test.ts:1386`) to 3 lines; and verifying `_integration.test.ts:920-958` refusal cases (`simplify-10`, `verify-2`, `published`, newer `execute-10` with `accepted.json`) both with `state.json` present (pointer path) and with `state.json` removed (legacy scan).
- [x] Update `readCheckpoint()` in `_runner.ts` so when `state.json` exists it validates `run.json`, `startup.json`/`resumedFrom`, exact field agreement (`state.runId === path.basename(dir)`, `plan`/`blob`/`originalHead`/`pinnedBase`/`resumedFrom`/`branch` match `run.json`, `base` matches derived base, `cwd` matches Git top-level), a bounded scan of `dir` refusing `published`/`draft`/`arp-*` always, refusing stage directories strictly past `nextStage` (`simplify-*`/`verify-*` when `nextStage === "execute"`; `verify-*` when `nextStage === "simplify"`), refusing any attempt newer than `acceptedAttempt` that contains `accepted.json`, and when `nextStage === "verify"` refusing any `verify-*` directory containing `handoff.json`, `recovered.json`, or `recovery-sessions` (while allowing unaccepted later attempts of `nextStage` with none of those files), `state.json` (`nextStage !== null`, `acceptedAttempt !== null`, `status === (lock?.active ? "running" : "stopped")`, `published === undefined`), the pointed `<stage>-N/accepted.json` (matching `head`, `writers`, and `simplifiedBy`), and per-`nextStage` live Git invariants (`execute`: `execute-N` + `head !== base` + `head !== originalHead` when resumed + `sliceBoundary` + `activeSlice(blob)`; `simplify`: `execute-N` + `head !== base` + `head !== originalHead` when resumed + zero unchecked tasks; `verify`: `simplify-N` + `ancestor(originalHead, head)` + zero unchecked tasks + valid `simplifiedBy`); fall back to legacy directory scanning only when `state.json` is absent.
- [x] Update `supervise()` in `_runner.ts` to: start at `resume?.checkpoint.nextStage ?? "execute"`, add `id(o.models.execute)` to `writers` only when `nextStage === "execute"`, reject `id(o.models.execute) === id(o.models.verify)` for every resume stage, reject `id(o.models.simplify) === id(o.models.verify)` for non-`verify` resume stages, validate verifier independence against `simplifiedBy` and pass `--simplified-by` using `resume.checkpoint.simplifiedBy` when resuming at `verify`, enforce strict order `accepted.json` → `state.json` → active `readCheckpoint` → `resume-checkpoint` after accepting `execute` (both next slice and transition to `simplify`) and after accepting `simplify`, and replace `acceptedExecute` with `acceptedStage` (set on `execute`, `simplify`, and `verify` accept) in `finally`.
- [x] Update `chooseStageModels(ctx, signal, overrides, writers, resumeStage?: ResumableStage)`, `runPlanCommand` (`savedContext: () => { writers: string[]; nextStage?: ResumableStage }`), `handlePlanCommand` (passing `() => ({ writers: [] })`), `handleResumeCommand`, and the `stage-runner-resume` command description in `index.ts` so `writers` includes `checkpoint.simplifiedBy`, `execute` stays excluded for all resume stages, unused `simplify` is not excluded when `resumeStage === "verify"`, and the description uses `` `Resume an accepted checkpoint: ${resumeUsage}` ``.
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all tests and typecheck to pass.
- [x] Commit with `feat(stage-runner): support multi-phase resume from state.json`.

**Task 2 evidence:** The focused model and pointer tests failed before implementation. After fixing the fixture's `phaseDisplay()` cleanup, `npm test`, `npm run test:integration` (154 passed), and `npm run typecheck` passed. The fixture's `_fixtures/pi.mjs` holds a live verifier before its handoff so the test can cancel it deterministically. The test uses only local Git and fixture authentication and publication.

### Task 3: Add root-level `verdict-<head>` invalidation hooks and fail-closed refusal tests
**Delivers:** `writeVerdictMarker()`/`hasVerdictMarker()` in `_state.ts` (with `deliberate:` unpruned-marker note) and commit-scoped `verdict-<prev>` invalidation across `verify-handoff-present` (before snapshot check in `verify` inner `finally`), `verify-recovery-start` (before fail-fast check), and `verify-accepted`/`publish-start`, blocking ancestor/sibling verifier-shopping and failing closed on write errors.
**Blocked by:** Task 2
**Traces to:** Requirement: Multi-phase `/stage-runner-resume` from `state.json`
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_state.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [x] Add failing tests in `_state.test.ts` and `_integration.test.ts` covering: `writeVerdictMarker()`/`hasVerdictMarker()` (including any `lstat` hit — file, symlink, or directory — returning `true`) and marker-refusal unit check; one integration test per hook (`verify-handoff-present`: verifier writes `handoff.json` AND dirties worktree → operator cleans tree → resume refused; `verify-recovery-start`: sibling cross-run refusal where Run B & Run C both start from Run A at same HEAD and Run C hits `BLOCKED` → Run B is refused; `publish-start`: Run B resumes Run A at `verify` → `VERIFIED` → publish fails → Run A refused and no `To resume:` line); and one fail-closed write test (pre-creating a directory at `root/verdict-<head>` so the atomic marker rename fails without interfering with lock release → no Recovery pane, no push, run stops with error).
- [x] Implement `writeVerdictMarker(root, head)` (with `deliberate:` comment on unpruned root markers) and `hasVerdictMarker(root, head)` (any `lstat` hit counts as a marker) in `_state.ts`, wire `writeVerdictMarker(root, prev)` + `nextStage: null` at `verify-handoff-present` (in `verify` inner `finally`, BEFORE the snapshot check can throw; on write failure ONLY, append write error to the snapshot/primary error and fail closed without entering recovery, otherwise continue to normal recovery), `verify-recovery-start` (after `signal.throwIfAborted()`, BEFORE the `pending || !snapshotChecked || verifies === 3` fail-fast check and before opening Recovery, failing closed on write error), and `verify-accepted`/`publish-start`, and check `hasVerdictMarker(root, head)` in `readCheckpoint()` for `simplify` and `verify` resumes.
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all tests and typecheck to pass.
- [x] Commit with `feat(stage-runner): invalidate verify checkpoints per head commit`.

**Task 3 evidence:** The marker unit test and dirty-verifier integration case failed before implementation. The first full integration run found eight ARP fixtures that assumed the run bundle was the only root entry. The fixtures now assert the exact bundle and commit marker. The focused checks and full rerun passed: 466 unit tests and 158 integration tests passed, and typecheck passed.

### Task 4: Update `README.md` and `AGENTS.md` and run final verification
**Delivers:** Accurate documentation of `state.json`, `verdict-<head>`, `_state.ts` module reference, and multi-phase `/stage-runner-resume`, plus full `npm run test:all` and explicit `chezmoi diff` verification.
**Blocked by:** Tasks 1-3
**Traces to:** All acceptance criteria
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`

- [x] Update `dot_pi/agent/exact_extensions/stage-runner/README.md` (`Resume an interrupted execute run`, updating step 1 and replacing the outdated `"If a later phase started…"` sentence, `Investigate a retained lock`, and adding `_state.ts` to `Module reference`) and `dot_pi/agent/AGENTS.md` (`Lifecycle`) to document `state.json`, `verdict-<head>`, and resuming at `execute`, `simplify`, or `verify`. A failing unit test is not practical for prose documentation; validation uses `lifecycle-prompts.test.mjs` and explicit `chezmoi diff`.
- [x] Run `cd dot_pi/agent && npm run test:all`; expect all unit, integration, typecheck, and smoke checks to pass.
- [x] Run `chezmoi --source "$(git rev-parse --show-toplevel)" diff ~/.pi/agent/extensions/stage-runner/_state.ts ~/.pi/agent/extensions/stage-runner/_state.test.ts ~/.pi/agent/extensions/stage-runner/_lock.ts ~/.pi/agent/extensions/stage-runner/_runner.ts ~/.pi/agent/extensions/stage-runner/index.ts ~/.pi/agent/extensions/stage-runner/_index.test.ts ~/.pi/agent/extensions/stage-runner/_integration.test.ts ~/.pi/agent/extensions/stage-runner/README.md ~/.pi/agent/AGENTS.md` and verify every changed target matches the source edits.
- [x] Confirm `git diff --check origin/main...HEAD` exits 0 with no whitespace or conflict markers.
- [x] Commit docs/verification ledger updates with `docs(stage-runner): document state.json and multi-phase resume`.

**Task 4 evidence:** `npm run test:all` passed with `PI_STAGE_RUNNER_CHILD` unset only for the test subprocess (466 unit tests passed, 4 skipped; 158 integration tests passed; typecheck and smoke passed). The focused `lifecycle-prompts.test.mjs` run passed all 8 tests. The explicit `chezmoi diff` preview included the nine listed targets and `_fixtures/pi.mjs`; all ten target renders matched their sources. `git diff --check` passed. No files were applied, and live operational sign-off remains pending.

Note: Keep temporary `dot_pi/agent/node_modules` installed until independent `/verify` completes, then remove it before final closeout.

## Post-publication validation
- **Live `state.json` inspection on next `/stage-runner` run:** After independent `/verify`, apply targets with `chezmoi --source "$PWD" apply`, restart Pi in Rex, and run `/stage-runner` on the next plan (structured event supervision). Owner: `@maruina`. Trigger: after `/verify` passes and targets are applied. Expected evidence: `~/.pi/agent/lifecycle-runs/<run-id>/state.json` exists with mode `0600` and tracks `phase`, `currentHead`, `writers`, `simplifiedBy`, and `published`. This observation gates only live operational sign-off. It does not gate building structured event supervision or replace pre-publication checks.

## Learning candidates
- 2026-12-02: A managed `/execute` child exports `PI_STAGE_RUNNER_CHILD=1`, so the default `npm test` command can exercise the child branch in tests that expect a normal TUI session. Unset it only for the test subprocess. Evidence: `dot_pi/agent/exact_extensions/lifecycle-preflight.test.mjs:245` expected `handled` but got `continue` with the inherited flag.
- 2026-12-02: A `phaseDisplay()` test that starts a phase must call `finish()` even if the underlying runner rejects. The first integration run printed the final `late-resume` pass but did not exit because the fixture left the display interval active. After registering `finish()` in test cleanup, the focused integration run exited normally.
