# Stage Runner Structured Event Delivery Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give external supervisors event-driven visibility into `/stage-runner` runs without terminal scraping or `rex block ls` guessing by recording recovery pane metadata in `state.json`, appending structured NDJSON records to `events.jsonl`, and correlating OSC 7501 `program_status` messages with `runId`.
**Smallest user-feedback slice:** Extend `RunState` in `_state.ts` with optional `recovery` metadata (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) and `appendRunEvent()` (`events.jsonl`), populate them from `supervise()` during lifecycle and recovery transitions, correlate OSC 7501 `msg` with `[<runId>]` in `index.ts`, and document the supervision contract in `README.md`.
**Out of Scope:** Adding custom Rex IPC event types outside OSC 7501 `program_status`. Emitting `events.jsonl` or `state.json` from `/stage-runner-design` or `/arp-review` (deferred to a follow-up if needed). Changing `readCheckpoint()` resume semantics or the `verdict-<head>` invalidation contract.
**Architecture:** Extend leaf module `dot_pi/agent/exact_extensions/stage-runner/_state.ts` (importing only from `_lock.ts`, `../_shared/fs.ts`, and `../_shared/rex.ts` `isRexId` — zero cycles) with `RecoveryState` validation in `readRunState()` and a bounded `appendRunEvent(dir, record)` helper writing `0o600` NDJSON lines to `events.jsonl` (file-only, not added to `RunnerEvent` so `phaseDisplay` is unaffected). In `supervise()` (`_runner.ts`), reuse the existing `phase("recovery")` state write, wrap `owner` (calling the original `owner(state)` first and propagating its errors, then mirroring `state.block` into `state.json` best-effort) and `onStatus` (mirroring `working`), clear `recovery` in `finally` around `await recovery(...)` unless `isUncertain()` is true (preserving `recovery` on uncertain stops for operator inspection), and append structured records to `events.jsonl` best-effort. In `index.ts`, extend `rexActivity()` with `setRunId(runId?: string)` (truncating message body before appending ` [${runId}]` so the run ID is never cut off by the 2,048-byte cap; calling `activity.end(...)` BEFORE `activity.setRunId(undefined)` in `runExclusive()` `finally`).
**Tech Stack:** TypeScript (Node.js ESM), Node `node:test`, Pi Coding Agent extension API, OSC 7501 / Rex `program_status`, `../_shared/rex.ts` (`isRexId`), chezmoi.

---

## Skills loaded and used
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Required before planning | Selected matching skills and structured provenance |
| `chezmoi` | `skill-loader` | Affected files live under `dot_pi/agent/` in the chezmoi source tree | Applied chezmoi source layout and explicit-target `chezmoi diff` validation |
| `feature-worktree` | `prompt-required` | Required before writing `plan.md` | Created `maruina/stage-runner-structured-events` from `origin/main` via Worktrunk |
| `write` | `skill-loader` | Drafting durable Markdown plan | Applied direct, concrete prose and exact symbol/file naming |

## Implementation Contract
### Components Affected
| Component | Files | Responsibility | Verification |
|---|---|---|---|
| State & event log leaf module | `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_state.test.ts` | Add optional `recovery` (`RecoveryState`) to `RunState` + validation in `readRunState()` (using `isRexId("block", ...)`); add `RunEventRecord` (`schemaVersion: 1`) and `appendRunEvent(dir, record)` writing `0o600` NDJSON to `events.jsonl` | `npm test` + `npm run typecheck` |
| Runner recovery & event emission | `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts` | Mirror `recovery` (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) in `state.json` via `owner`/`onStatus` wrappers and clear in `finally` unless `isUncertain()`; append file-only lifecycle records to `events.jsonl` best-effort | `npm run test:integration` |
| OSC 7501 `runId` correlation | `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts` | Add `setRunId(runId?: string)` to `rexActivity()` (truncate body first, then append ` [${runId}]` if absent, within 2,048 bytes); wire `run-start` and `finally` (`activity.end(...)` before `activity.setRunId(undefined)`) in `runExclusive()` | `npm test` |
| Documentation | `dot_pi/agent/exact_extensions/stage-runner/README.md` | Document `events.jsonl` record table, `state.json` `recovery` fields, and OSC 7501 `[<runId>]` correlation | `npm run test:all` + explicit `chezmoi diff` |

### Key Decisions
- **User-approved scope (source of truth, 2026-12-02):** Third and final PR of the user-approved 3-PR sequence (following `#247` model flags and `#248` `state.json` + multi-phase resume), including the `[<runId>]` suffix in visible OSC 7501 Rex status messages and keeping `recovery` metadata on uncertain stops.
- **`events.jsonl` schema (`schemaVersion: 1`, file-only — not added to `RunnerEvent` so `phaseDisplay` is unaffected):**
  Every line is a JSON object with `{ schemaVersion: 1, ts: "<ISO-8601>", runId: "<run-id>", type, ... }`:

| `type` | Additional fields | When emitted |
|---|---|---|
| `run-start` | `plan`, `branch`, `resumedFrom?` | Right after `run-start` event in `supervise()` |
| `phase` | `phase`, `launch?`, `slice?` | Inside `phase()` helper on every phase transition |
| `recovery-opened` | `stage`, `blockId`, `failureFile`, `attemptDir` | Inside `owner(state)` wrapper once `state.block` is assigned (emitted once per recovery attempt) |
| `recovery-status` | `stage`, `working` | Inside `onStatus(working)` callback during recovery |
| `stage-accepted` | `stage`, `attempt`, `head`, `recovered` | After `<stage>-N/accepted.json` is written |
| `published` | `url`, `number`, `head` | After `published` marker is written |
| `resume-checkpoint` | `resumeRunId` | Whenever `resume-checkpoint` is emitted |
| `run-end` | `status` (`"completed" \| "stopped" \| "uncertain"`), `outcome` (truncated via `safe()`), `resume` (`string \| null`, the resumable run ID if eligible or `null`) | Last record in outer `finally` on EVERY exit path: on success after `updateState({ status: "completed" })` and `finalizeRun()`, and on stop/failure after `finalizeRun()` and the `resume-checkpoint`/`resume-unavailable` decision |

- **Backward-compatible `rexActivity()` API:** `rexActivity(write)` keeps its existing signature and adds `setRunId(runId?: string)`. When `runId` is unset, OSC 7501 `msg` is unchanged so all existing `_runner.test.ts` assertions remain valid. When `runId` is set, non-clear status messages truncate the message body first so ` [${runId}]` fits within the 2,048-byte `msg` cap, then check whether the truncated body already contains `runId` before appending ` [${runId}]`. In `runExclusive()` `finally`, call `activity.end(state, outcome)` BEFORE `activity.setRunId(undefined)` so terminal `done`/`error` records carry `[<runId>]`.
- **`events.jsonl` is strictly advisory (best-effort):** `appendRunEvent()` opens `events.jsonl` with `O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW` and mode `0o600`, verifies via `fstatSync` that it is a regular file owned by `process.getuid()` with `!(mode & 0o077)`, and writes one UTF-8 NDJSON line capped at 16 KiB (with a `deliberate:` comment noting per-run files are pruned by `prune()`). In `supervise()`, `emitEvent()` catches and ignores `appendRunEvent()` failures so advisory logging can never abort a stage, trigger recovery, or mask a primary error.
- **`recovery` metadata lifecycle in `state.json`:** Reuse the existing `phase("recovery")` write in `supervise()`. Set `recovery: { stage, failureFile, attemptDir }` before calling `recovery()`. Wrap `owner(state)` so the original `owner(state)` executes first (preserving `Lost lock ownership` errors), then mirror `state.block` into `state.json` best-effort (when `state.block` is present; an uncertain split such as `recover-uncertain` fails before `state.block` is assigned, so `recovery` is retained without `blockId` and no `recovery-opened` event is emitted, whereas `recover-cancel-identity` fails after `state.block` is assigned and retains `recovery.blockId`). Mirror `working` in `onStatus` best-effort. In a `finally` block around `await recovery(...)`, clear `recovery` (`undefined`) UNLESS `isUncertain()` is true. `readCheckpoint()` ignores `recovery`'s semantics during resume, while `readRunState()` fails closed on malformed `recovery` metadata.

### Implementation Constraints
- Edit only chezmoi source files under `dot_pi/agent/`.
- Zero circular imports among `dot_pi/agent/exact_extensions/stage-runner/*.ts` (enforced by `_runner.test.ts`).
- `events.jsonl` must use mode `0o600` inside the `0o700` run directory and never log tokens, credentials, or raw diffs.
- Run `npm ci --ignore-scripts` in `dot_pi/agent/` before running tests; keep `dot_pi/agent/node_modules` installed until independent `/verify` completes.

### Security and Observability Requirements
- `events.jsonl` records only bounded metadata (`outcome` truncated via `safe()` — acceptable inside the private `0o700` run directory), never tokens or raw transcripts.
- `readRunState()` validates `recovery` strictly when present (`stage` in `["execute", "simplify", "verify"]`, optional `blockId` validated via `isRexId("block", value)`, `failureFile`/`attemptDir` via `absolutePath`, optional `working` boolean).

### Failure Modes to Handle
- **Advisory `events.jsonl` write fails (e.g. `events.jsonl` is a directory or line exceeds 16 KiB):** `supervise()` catches and ignores the error so the run completes normally and primary errors are never masked.
- **Recovery canceled vs uncertain stop:** `finally` around `await recovery(...)` clears `recovery` on normal exit and non-uncertain errors/cancellation, and retains `recovery` when `isUncertain()` is true (with `blockId` when split succeeded as in `recover-cancel-identity`, and without `blockId` when split failed before assigning a block as in `recover-uncertain`).
- **`owner(state)` throws `Lost lock ownership`:** Original `owner(state)` runs first in the wrapper and its error propagates untouched; only the secondary `state.json` mirror write is best-effort.
- **Long OSC `msg` (> 2,048 bytes):** Message body is truncated first so ` [${runId}]` is never cut off.

### Rollout and Rollback
- **Owner:** `@maruina`
- **Rollout:** Run `npm run test:all`, verify explicit `chezmoi diff`, apply reviewed targets, restart Pi, run `/stage-runner-doctor`.
- **Rollback:** Revert the PR commit on `main`, reapply explicit targets, and restart Pi. Existing `state.json` files without `recovery` remain valid.

### Test Strategy
- **Unit seam (`npm test`):** `_state.test.ts` tests `readRunState()` with valid and invalid `recovery` objects (using `isRexId("block", ...)`) and `appendRunEvent()` (`0o600` mode, `O_NOFOLLOW` symlink rejection, non-private mode rejection, valid NDJSON lines, oversized-line rejection). `_runner.test.ts` tests `rexActivity()` with `setRunId()` appending `[<runId>]`, truncating a >2,048-byte body before checking containment so `[<runId>]` is never cut off, avoiding duplication when the truncated body already contains `runId`, carrying `[<runId>]` on `end("done"|"error")`, clearing on `setRunId(undefined)`, and leaving `end("clear")` unchanged.
- **Integration seam (`npm run test:integration`):** `_integration.test.ts` verifies: (1) a full run writes `0o600` `events.jsonl` whose record types contain `run-start`, `phase`, `stage-accepted`, `resume-checkpoint`, `published`, and terminal `run-end` (with `status: "completed"` and `resume: null`), (2) `recover-cancel` reads live `state.json` while the recovery pane is waiting (`.ready`/`.pid.waiting`) asserting `recovery.blockId === "block:fixture-recovery"` and `recovery.failureFile`, then asserts `state.json.recovery` is cleared after cancel and `events.jsonl` contains `recovery-opened` and terminal `run-end`, (3) `recover-cancel-identity` retains `state.json.recovery` with `blockId: "block:fixture-recovery"` while `recover-uncertain` retains `state.json.recovery` without `blockId` and emits no `recovery-opened`, and (4) reusing an existing fast-path scenario with `events.jsonl` pre-created as a directory on `run-start` completes without error.
- **Full gate (`npm run test:all`):** Unit, integration, typecheck, and smoke checks.

### Validation Limits
- Integration tests use fixture Rex/Pi scripts (`_fixtures/rex.mjs` emitting `block:fixture-recovery`) rather than a live Rex server (accepted existing limit; OSC 7501 emission is verified by unit tests in `_runner.test.ts` and live observation on the next Rex run).

## Acceptance Criteria
### Requirement: `state.json` recovery metadata and `events.jsonl` NDJSON log
The system SHALL record recovery pane metadata (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) in `state.json` during recovery (clearing it in `finally` unless `isUncertain()` is true) and append `0o600` `schemaVersion: 1` NDJSON lifecycle records to `events.jsonl`.

#### Scenario: Full run writes structured `events.jsonl`
- GIVEN an unstarted plan run through `/stage-runner`
- WHEN the run completes through `execute`, `simplify`, `verify`, and `publish`
- THEN `events.jsonl` exists with mode `0o600` and contains valid `schemaVersion: 1` JSON lines in chronological order for `run-start`, `phase`, `stage-accepted`, `published`, and `run-end`

#### Scenario: Recovery run exposes live `blockId` in `state.json`, clears on normal/canceled exit, and retains on uncertain stop
- GIVEN a stage failure that opens a Rex Recovery pane (`block:fixture-recovery`)
- WHEN recovery is live (`recover-cancel` waiting), completes cleanly or is canceled (non-uncertain), versus when recovery stops uncertain after split (`recover-cancel-identity`) or before split assigns a block (`recover-uncertain`)
- THEN `state.json` exposes `recovery.blockId === "block:fixture-recovery"` and `recovery.failureFile` while live, `events.jsonl` contains `recovery-opened` whenever `blockId` was assigned, normal and canceled exits clear `state.json.recovery`, `recover-cancel-identity` retains `state.json.recovery` with `blockId: "block:fixture-recovery"`, and `recover-uncertain` retains `state.json.recovery` without `blockId` and emits no `recovery-opened`

#### Scenario: Negative — invalid `recovery` metadata fails `readRunState()`
- GIVEN a `state.json` with an invalid `recovery.blockId` (failing `isRexId("block", ...)`) or non-absolute `recovery.failureFile`
- WHEN `readRunState()` reads it
- THEN it throws `"Invalid state.json schema"`

#### Scenario: Negative — advisory `events.jsonl` write failure does not abort a run
- GIVEN `events.jsonl` is pre-created as a directory inside the run directory on `run-start`
- WHEN `/stage-runner` runs to completion
- THEN `appendRunEvent()` failures are ignored and the run completes without error

### Requirement: OSC 7501 `runId` correlation
The system SHALL include `[<runId>]` in OSC 7501 `program_status` messages (including terminal `done`/`error`) whenever a run ID is active, without breaking existing callers that omit `runId`.

#### Scenario: `rexActivity` appends `[<runId>]` when active, preserves it under truncation, and omits it when cleared
- GIVEN `rexActivity(write)`
- WHEN `setRunId("run-123-...")` is called before `phase("execute")`, `recovery(<3000-byte message>)`, and `end("done", "Run complete")`, and then `setRunId(undefined)` is called
- THEN each encoded `msg` ends with `[run-123-...]` within 2,048 bytes (without duplicating `runId` when already present), and subsequent messages after `setRunId(undefined)` omit `[run-...]`

#### Scenario: Negative — `clear` record never carries `msg` or `runId`
- GIVEN `rexActivity(write)` with an active `runId`
- WHEN `end("clear")` is called
- THEN the emitted sequence is `\x1b]7501;state=clear:id=stage-runner\x1b\\`

## Execution Plan
### Task 1: Add `RecoveryState` and `appendRunEvent()` in `_state.ts` and OSC 7501 `setRunId()` in `index.ts`
**Delivers:** Validated `recovery` field in `RunState` (using `isRexId`), `0o600` NDJSON `appendRunEvent()` in `_state.ts`, and backward-compatible `setRunId()` in `rexActivity()` (`index.ts`), with unit tests in `_state.test.ts` and `_runner.test.ts`.
**Blocked by:** None
**Traces to:** Requirement: `state.json` recovery metadata and `events.jsonl` NDJSON log; Requirement: OSC 7501 `runId` correlation
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_state.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [ ] Install dependencies in `dot_pi/agent/` with `npm ci --ignore-scripts` if `dot_pi/agent/node_modules` is absent.
- [ ] Add failing unit tests in `_state.test.ts` (valid/invalid `recovery` field in `readRunState()`, `appendRunEvent()` writing `0o600` `schemaVersion: 1` NDJSON lines, rejecting symlinks via `O_NOFOLLOW`, rejecting non-private mode, and rejecting oversized >16 KiB lines) and `_runner.test.ts` (`rexActivity().setRunId()` appending `[<runId>]`, truncating a >2,048-byte body before checking containment so `[<runId>]` is never cut off, avoiding duplication when the truncated body already includes `runId`, carrying `[<runId>]` on `end("done"|"error")`, clearing on `setRunId(undefined)`, and leaving `end("clear")` unchanged).
- [ ] Update `_state.ts` (importing `isRexId` from `../_shared/rex.ts`) with `RecoveryState`, `RunEventRecord` (`schemaVersion: 1`), `recovery` validation in `readRunState()`, and `appendRunEvent(dir, record)` (`O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW`, mode `0o600`, `fstatSync` regular-file/uid/mode check, max 16 KiB per line, with `deliberate:` pruning note).
- [ ] Update `rexActivity()` and `runExclusive()` in `index.ts` to add `setRunId(runId?: string)` (truncating message body first, then checking containment and appending ` [${runId}]`), set it on `event.type === "run-start"`, and call `activity.end(state, outcome)` BEFORE `activity.setRunId(undefined)` in `finally`.
- [ ] Run `cd dot_pi/agent && npm test && npm run typecheck`; expect all unit tests, cycle check, and typecheck to pass.
- [ ] Commit with `feat(stage-runner): add recovery state schema, events.jsonl, and OSC runId correlation`.

### Task 2: Wire `events.jsonl` and live `recovery` metadata in `supervise()`
**Delivers:** `supervise()` mirrors `recovery` (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) in `state.json` during recovery (clearing in `finally` unless `isUncertain()` is true) and appends file-only `schemaVersion: 1` lifecycle records to `events.jsonl` best-effort, verified by integration tests.
**Blocked by:** Task 1
**Traces to:** Requirement: `state.json` recovery metadata and `events.jsonl` NDJSON log
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [ ] Add failing integration assertions in `_integration.test.ts` verifying: (1) a completed full run writes `0o600` `events.jsonl` whose record types include `run-start`, `phase`, `stage-accepted`, `resume-checkpoint`, `published`, and final `run-end` (`status: "completed"`, `resume: null`), (2) `recover-cancel` reads live `state.json` while waiting (`.ready`/`.pid.waiting`) asserting `recovery.blockId === "block:fixture-recovery"` and `recovery.failureFile`, then asserts `state.json.recovery` is cleared after cancel and `events.jsonl` contains `recovery-opened` and final `run-end`, (3) `recover-cancel-identity` retains `state.json.recovery` with `blockId: "block:fixture-recovery"` while `recover-uncertain` retains `state.json.recovery` without `blockId` and emits no `recovery-opened`, and (4) reusing an existing scenario with `events.jsonl` pre-created as a directory on `run-start` completes without error.
- [ ] Update `supervise()` and `recoverStage()` in `_runner.ts` to add a best-effort `emitEvent()` helper calling `appendRunEvent()` (file-only, not routed to `RunnerEvent`), wrap `owner` (calling original `owner(state)` first and propagating errors, then mirroring `state.block` into `state.json` best-effort and emitting `recovery-opened` once) and `onStatus` (mirroring `working` and emitting `recovery-status`), clear `recovery` in `finally` around `await recovery(...)` unless `isUncertain()` is true, and emit `run-start`, `phase`, `stage-accepted`, `published`, `resume-checkpoint`, and terminal `run-end` (as the very last record in the outer `finally` after `finalizeRun()` and the resume decision, with `resume: <runId> | null`) per the record table.
- [ ] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all unit, integration, and typecheck checks to pass.
- [ ] Commit with `feat(stage-runner): emit events.jsonl and recovery pane metadata in state.json`.

### Task 3: Document event-driven supervision in `README.md` and run final verification
**Delivers:** Updated `README.md` documenting the `events.jsonl` record table, `state.json` `recovery` metadata, and OSC 7501 `[<runId>]` correlation, plus full `npm run test:all` and explicit `chezmoi diff` verification.
**Blocked by:** Tasks 1-2
**Traces to:** All acceptance criteria
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`

- [ ] Update `dot_pi/agent/exact_extensions/stage-runner/README.md` (`Start or cancel a run`, `Recover in the Rex split`, and `Investigate a retained lock`) to document the `events.jsonl` record table, `state.json` `recovery` metadata (`blockId`, `failureFile`, `working`, retained on uncertain stops), and OSC 7501 `[<runId>]` correlation for event-driven supervisors (no `dot_pi/agent/AGENTS.md` change needed because `AGENTS.md` summarizes only the high-level lifecycle commands). A failing unit test is not practical for prose documentation; validation uses `npm run test:all` and explicit `chezmoi diff`.
- [ ] Run `cd dot_pi/agent && npm run test:all`; expect all unit, integration, typecheck, and smoke checks to pass.
- [ ] Run `chezmoi --source "$(git rev-parse --show-toplevel)" diff ~/.pi/agent/extensions/stage-runner/_state.ts ~/.pi/agent/extensions/stage-runner/_state.test.ts ~/.pi/agent/extensions/stage-runner/_runner.ts ~/.pi/agent/extensions/stage-runner/index.ts ~/.pi/agent/extensions/stage-runner/_runner.test.ts ~/.pi/agent/extensions/stage-runner/_integration.test.ts ~/.pi/agent/extensions/stage-runner/README.md` and verify every changed target matches the source edits.
- [ ] Confirm `git diff --check origin/main...HEAD` exits 0 with no whitespace or conflict markers.
- [ ] Commit docs/verification ledger updates with `docs(stage-runner): document structured events and recovery metadata`.

Note: Keep temporary `dot_pi/agent/node_modules` installed until independent `/verify` completes, then remove it before final closeout.

## Post-publication validation
- **Live event-driven supervision observation:** After independent `/verify`, apply reviewed targets with `chezmoi --source "$PWD" apply`, restart Pi in Rex, and observe a `/stage-runner` run via `rex events -s "$REX_BLOCK" --json`. Owner: `@maruina`. Trigger: after `/verify` passes and targets are applied, before relying on event-driven external supervisors. Expected evidence: OSC 7501 `program_status_changed` records carry `[<runId>]`, and `~/.pi/agent/lifecycle-runs/<runId>/events.jsonl` records `0o600` NDJSON transitions ending with `run-end`. Gates: adopting event-driven external supervision scripts.
