# Stage Runner Structured Event Delivery Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give external supervisors event-driven visibility into `/stage-runner` runs without terminal scraping or `rex block ls` guessing by recording recovery pane metadata in `state.json`, appending structured NDJSON records to `events.jsonl`, and correlating OSC 7501 `program_status` messages with `runId`.
**Smallest user-feedback slice:** Extend `RunState` in `_state.ts` with optional `recovery` metadata (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) and `appendRunEvent()` (`events.jsonl`), populate them from `supervise()` during lifecycle and recovery transitions, correlate OSC 7501 `msg` with `[<runId>]` in `index.ts`, and document the supervision contract in `README.md`.
**Out of Scope:** Adding custom Rex IPC event types outside OSC 7501 `program_status`. Emitting `events.jsonl` or `state.json` from `/stage-runner-design` or `/arp-review` (deferred to a follow-up if needed). Changing `readCheckpoint()` resume semantics or the `verdict-<head>` invalidation contract.
**Architecture:** Extend leaf module `dot_pi/agent/exact_extensions/stage-runner/_state.ts` (importing only from `_lock.ts`, `../_shared/fs.ts`, and `../_shared/rex.ts` `isRexId` — zero cycles) with `RecoveryState` validation in `readRunState()` and a bounded `appendRunEvent(dir, record)` helper writing `0o600` NDJSON lines to `events.jsonl` (file-only, not added to `RunnerEvent` so `phaseDisplay` is unaffected). In `supervise()` (`_runner.ts`), pass initial `recovery: { stage, failureFile, attemptDir }` into `updateState({ phase: "recovery", recovery })`, wrap `owner` (calling the original `owner(state)` first and propagating its errors, then mirroring `state.block` into `state.json` best-effort) and `onStatus` (mirroring `working` only when `state.recovery` exists), clear `recovery` in `finally` around `await recovery(...)` unless `isUncertain()` is true (preserving `recovery` on uncertain stops for operator inspection), and append structured records via `emitEvent()` (which stamps `schemaVersion: 1`, `ts`, and `runId`) best-effort. In `index.ts`, extend `rexActivity()` with `setRunId(runId?: string)` that always truncates the message body first and appends ` [${runId}]` to non-clear messages, and clears `runId` inside `rexActivity.end()` right after reporting the terminal record (so `runExclusive()` only sets `runId` on `run-start`).
**Tech Stack:** TypeScript (Node.js ESM), Node `node:test`, Pi Coding Agent extension API, OSC 7501 / Rex `program_status`, `../_shared/rex.ts` (`isRexId`), chezmoi.

---

## Skills loaded and used
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Required before planning | Selected matching skills and structured provenance |
| `chezmoi` | `skill-loader` | Affected files live under `dot_pi/agent/` in the chezmoi source tree | Applied chezmoi source layout and explicit-target `chezmoi diff` validation |
| `feature-worktree` | `prompt-required` | Required before writing `plan.md` | Created `maruina/stage-runner-structured-events` from `origin/main` via Worktrunk |
| `write` | `skill-loader` | Drafting durable Markdown plan | Applied direct, concrete prose and exact symbol/file naming |

### Execution
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Select execution guidance | Matched state, terminal output, and documentation work to skills |
| `chezmoi` | `skill-loader` | Managed Pi extension sources | Kept edits in the source worktree and did not apply targets |
| `codebase-research` | `skill-loader` | State reader and OSC status behavior affect multiple callers | Traced `readRunState()`, `rexActivity()`, and the runner lifecycle before editing |
| `write` | `skill-loader` | Ledger and commit prose | Recorded findings with exact commands and names |
| `learning-candidates` | `prompt-required` | Managed child environment affected the test suite | Recorded the test isolation requirement |
| `cli-best-practices` | `skill-loader` | External supervisors consume command status | Used versioned NDJSON records and retained the human-facing status text |
| `diataxis` | `skill-loader` | Operator and supervisor documentation | Separated the record table from operator steps |
| `rex` | `agent-selected` | Live validation names a Rex session event stream | Confirmed a full pane ID selects its containing session in `rex events` |

## Implementation Contract
### Components Affected
| Component | Files | Responsibility | Verification |
|---|---|---|---|
| State & event log leaf module | `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_state.test.ts` | Add optional `recovery` (`RecoveryState`) to `RunState` + validation in `readRunState()` (using `isRexId("block", ...)`); add `RunEventRecord` (`schemaVersion: 1`) and `appendRunEvent(dir, record)` writing `0o600` NDJSON to `events.jsonl` | `npm test` + `npm run typecheck` |
| Runner recovery & event emission | `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_fixtures/rex.mjs` | Mirror `recovery` (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) in `state.json` via `owner`/`onStatus` wrappers and clear in `finally` unless `isUncertain()`; append file-only lifecycle records to `events.jsonl` best-effort; add gated `events` stream branch in `_fixtures/rex.mjs` for `recover-cancel` | `npm run test:integration` |
| OSC 7501 `runId` correlation | `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts` | Add `setRunId(runId?: string)` to `rexActivity()` (truncate body first, always append ` [${runId}]` within 2,048 bytes, and clear `runId` inside `end()` after emitting the terminal record); wire `run-start` in `runExclusive()` | `npm test` |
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
| `run-end` | `status` (`"completed" \| "stopped" \| "uncertain"`), `outcome` (truncated via `safe()`), `resume` (`string \| null`, the resumable run ID if eligible or `null`) | Last record in outer `finally` on EVERY normal/error exit path: on success after `updateState({ status: "completed" })` and `finalizeRun()` (reporting the command outcome, so `"stopped"` if `finalizeRun()` throws on the success path), and on stop/failure after `finalizeRun()` and the `resume-checkpoint`/`resume-unavailable` decision |

- **Backward-compatible `rexActivity()` API:** `rexActivity(write)` keeps its existing signature and adds `setRunId(runId?: string)`. When `runId` is unset, OSC 7501 `msg` is unchanged so all existing `_runner.test.ts` assertions remain valid. When `runId` is set, non-clear status messages truncate the message body first so ` [${runId}]` fits within the 2,048-byte `msg` cap and always append ` [${runId}]` (even when the body already mentions `runId`, such as `"Run complete; evidence .../run-..."`, so supervisors can match `\[(run-[^\]]+)\]$` reliably). `rexActivity.end(state, message)` emits the terminal record first and then resets `runId = undefined` internally, so `runExclusive()` only calls `activity.setRunId(event.runId)` on `run-start` and the ordering is directly unit-tested in `rexActivity()`.
- **`events.jsonl` is strictly advisory (best-effort):** `emitEvent()` stamps `schemaVersion: 1`, `ts`, and `runId` onto each record and calls `appendRunEvent(dir, record)`, which opens `events.jsonl` with `O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW` and mode `0o600`, verifies via `fstatSync` that it is a regular file owned by `process.getuid()` with `!(mode & 0o077)`, and writes one UTF-8 NDJSON line capped at 16 KiB via a single `writeSync` with a length check that throws on a short write (with a `deliberate:` comment noting per-line 16 KiB cap, human-turn-bounded record count, and per-run pruning by `prune()`). In `supervise()`, `emitEvent()` catches and ignores `appendRunEvent()` failures so advisory logging can never abort a stage, trigger recovery, or mask a primary error.
- **`recovery` metadata lifecycle in `state.json`:** Write `updateState({ phase: "recovery", recovery: { stage, failureFile, attemptDir } })` at the existing `phase({ phase: "recovery", ... })` call (`_runner.ts:578`), starting the `try`/`finally` block immediately after that write so pre-recovery throws never leave stale `recovery` metadata. Wrap `owner(state)` so the original `owner(state)` executes first (preserving `Lost lock ownership` errors), then mirror `state.block` into `state.json` best-effort (when `state.block` is present; an uncertain split such as `recover-uncertain` fails before `state.block` is assigned, so `recovery` is retained without `blockId` and no `recovery-opened` event is emitted, whereas `recover-cancel-identity` fails after `state.block` is assigned and retains `recovery.blockId`). In `onStatus(working)`, call `o.onEvent` first, then guard the best-effort mirror of `state.recovery.working` (only when `state.recovery` exists) and `emitEvent("recovery-status")`. In the `finally` block around `await recovery(...)`, clear `recovery` (`undefined`) UNLESS `isUncertain()` is true: when `recovery()` resolves, a failed clear propagates normally; when `recovery()` rejects, the clear is best-effort so the primary recovery error is never masked. `readCheckpoint()` ignores `recovery`'s semantics during resume, while `readRunState()` fails closed on malformed `recovery` metadata.

### Implementation Constraints
- Edit only chezmoi source files under `dot_pi/agent/`.
- Zero circular imports among `dot_pi/agent/exact_extensions/stage-runner/*.ts` (enforced by `_runner.test.ts`).
- `events.jsonl` must use mode `0o600` inside the `0o700` run directory and never log tokens, credentials, or raw diffs.
- Run `npm ci --ignore-scripts` in `dot_pi/agent/` before running tests; keep `dot_pi/agent/node_modules` installed until independent `/verify` completes.

### Security and Observability Requirements
- `events.jsonl` records only bounded metadata (`outcome` truncated via `safe()` — acceptable inside the private `0o700` run directory), never tokens or raw transcripts.
- `readRunState()` validates `recovery` strictly when present (`stage` in `["execute", "simplify", "verify"]`, optional `blockId` validated via `isRexId("block", value)`, `failureFile`/`attemptDir` via `absolutePath`, optional `working` boolean).

### Failure Modes to Handle
- **Abnormal process termination without `run-end` (crash, `SIGKILL`, host restart):** A supervisor must treat a missing `run-end` as unresolved, inspect `state.json.status`, the lock file's `pid`, and stale `updatedAt`, and ignore any incomplete trailing line in `events.jsonl`.
- **Advisory `events.jsonl` write fails (e.g. `events.jsonl` is a directory or line exceeds 16 KiB):** `supervise()` catches and ignores the error so the run completes normally and primary errors are never masked.
- **Recovery canceled vs uncertain stop:** `finally` around `await recovery(...)` clears `recovery` on normal exit and non-uncertain errors/cancellation (propagating a clear write error when `recovery()` resolved, and keeping it best-effort when `recovery()` rejected so the primary error is never masked), and retains `recovery` when `isUncertain()` is true (with `blockId` when split succeeded as in `recover-cancel-identity`, and without `blockId` when split failed before assigning a block as in `recover-uncertain`).
- **`owner(state)` throws `Lost lock ownership`:** Original `owner(state)` runs first in the wrapper and its error propagates untouched; only the secondary `state.json` mirror write is best-effort.
- **Long OSC `msg` (> 2,048 bytes):** Message body is truncated first so ` [${runId}]` is never cut off.

### Rollout and Rollback
- **Owner:** `@maruina`
- **Rollout:** Run `npm run test:all`, verify explicit `chezmoi diff`, apply reviewed targets, restart Pi, run `/stage-runner-doctor`.
- **Rollback:** Revert the PR commit on `main`, reapply explicit targets, and restart Pi. Existing `state.json` files without `recovery` remain valid.

### Test Strategy
- **Unit seam (`npm test`):** `_state.test.ts` tests `readRunState()` with valid and invalid `recovery` objects (using `isRexId("block", ...)`) and `appendRunEvent()` (`0o600` mode, `O_NOFOLLOW` symlink rejection, non-private mode rejection, valid NDJSON lines, oversized-line rejection). `_runner.test.ts` tests `rexActivity()` with `setRunId()` always appending `[<runId>]` (including when the `done` body already contains `runId`), truncating a >2,048-byte body so `[<runId>]` is never cut off, carrying `[<runId>]` on `end("done"|"error")` and then clearing `runId` automatically for subsequent messages, and leaving `end("clear")` unchanged.
- **Integration seam (`npm run test:integration`):** `_integration.test.ts` verifies: (1) a full run writes `0o600` `events.jsonl` starting with `run-start`, containing `phase`, `stage-accepted`, `resume-checkpoint`, and `published`, and ending with `run-end` (`status: "completed"`, `resume: null`), (2) `recover-cancel` (with a gated `events` branch in `_fixtures/rex.mjs` for `FAIL === "recover-cancel"` emitting one `session_event` / `block_event` `program_status_changed` working line and staying open until `SIGTERM`) polls `state.json` with a bound until `recovery.working === true`, asserts `recovery.blockId === "block:fixture-recovery"` and `recovery.failureFile`, then asserts `state.json.recovery` is cleared after cancel and `events.jsonl` contains exactly one `recovery-opened`, a `recovery-status`, and terminal `run-end`, (3) `recover-cancel-identity` retains `state.json.recovery` with `blockId: "block:fixture-recovery"` while `recover-uncertain` retains `state.json.recovery` without `blockId` and emits no `recovery-opened`, and both end `events.jsonl` with `run-end` (`status: "uncertain"`), and (4) an `events-unwritable` scenario pre-creating `events.jsonl` as a directory on `run-start` completes without error.
- **Full gate (`npm run test:all`):** Unit, integration, typecheck, and smoke checks.

### Validation Limits
- Integration tests use fixture Rex/Pi scripts (`_fixtures/rex.mjs` emitting `block:fixture-recovery`) rather than a live Rex server (accepted existing limit; OSC 7501 emission is verified by unit tests in `_runner.test.ts` and live observation on the next Rex run).

## Acceptance Criteria
### Requirement: `state.json` recovery metadata and `events.jsonl` NDJSON log
The system SHALL record recovery pane metadata (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) in `state.json` during recovery (clearing it in `finally` unless `isUncertain()` is true) and append `0o600` `schemaVersion: 1` NDJSON lifecycle records to `events.jsonl`.

#### Scenario: Full run writes structured `events.jsonl`
- GIVEN an unstarted plan run through `/stage-runner`
- WHEN the run completes through `execute`, `simplify`, `verify`, and `publish`
- THEN `events.jsonl` exists with mode `0o600` and contains valid `schemaVersion: 1` JSON lines starting with `run-start`, including `phase`, `stage-accepted`, `resume-checkpoint`, and `published`, and ending with `run-end` (`status: "completed"`, `resume: null`)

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

#### Scenario: `rexActivity` appends `[<runId>]` when active, preserves it under truncation, and clears it after `end()`
- GIVEN `rexActivity(write)`
- WHEN `setRunId("run-123-...")` is called before `phase("execute")`, `recovery(<3000-byte message>)`, and `end("done", "Run complete; evidence /tmp/run-123-...")`, followed by another `phase("execute")`
- THEN each encoded `msg` through `end("done", ...)` ends with `[run-123-...]` within 2,048 bytes (even when the body already mentions `run-123-...`), and subsequent messages after `end()` omit `[run-...]`

#### Scenario: Negative — `clear` record never carries `msg` or `runId`
- GIVEN `rexActivity(write)` with an active `runId`
- WHEN `end("clear")` is called
- THEN the emitted sequence is `\x1b]7501;state=clear:id=stage-runner\x1b\\`

## Execution Plan
### Task 1: Add `RecoveryState` and `appendRunEvent()` in `_state.ts` and OSC 7501 `setRunId()` in `index.ts`
**Delivers:** Validated `recovery` field in `RunState` (using `isRexId`), `0o600` NDJSON `appendRunEvent()` in `_state.ts`, and backward-compatible `setRunId()` in `rexActivity()` (`index.ts`), with unit tests in `_state.test.ts` and `_runner.test.ts`.
**Blocked by:** None
**Execution writer:** openai/gpt-6.2-sol
**Traces to:** Requirement: `state.json` recovery metadata and `events.jsonl` NDJSON log; Requirement: OSC 7501 `runId` correlation
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_state.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [x] Install dependencies in `dot_pi/agent/` with `npm ci --ignore-scripts` if `dot_pi/agent/node_modules` is absent.
- [x] Add failing unit tests in `_state.test.ts` (valid/invalid `recovery` field in `readRunState()`, `appendRunEvent()` writing `0o600` `schemaVersion: 1` NDJSON lines, rejecting symlinks via `O_NOFOLLOW`, rejecting non-private mode, and rejecting oversized >16 KiB lines) and `_runner.test.ts` (`rexActivity().setRunId()` always appending `[<runId>]` including when the `done` body already mentions `runId`, truncating a >2,048-byte body so `[<runId>]` is never cut off, clearing `runId` inside `end()` after emitting the terminal record, and leaving `end("clear")` unchanged).
- [x] Update `_state.ts` (importing `isRexId` from `../_shared/rex.ts`) with `RecoveryState`, `RunEventRecord` (`schemaVersion: 1`), `recovery` validation in `readRunState()`, and `appendRunEvent(dir, record)` (`O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW`, mode `0o600`, `fstatSync` regular-file/uid/mode check, single `writeSync` with length check throwing on short write, max 16 KiB per line, with `deliberate:` note covering line cap, human-turn-bounded record count, and `prune()`).
- [x] Update `rexActivity()` and `runExclusive()` in `index.ts` to add `setRunId(runId?: string)` (truncating message body first and always appending ` [${runId}]` on non-clear messages), reset `runId = undefined` inside `end()` after reporting, and call `activity.setRunId(event.runId)` on `event.type === "run-start"`.
- [x] Run `cd dot_pi/agent && npm test && npm run typecheck`; expect all unit tests, cycle check, and typecheck to pass.
- [x] Commit with `feat(stage-runner): add recovery state schema, events.jsonl, and OSC runId correlation`.

The focused tests failed before implementation and passed after implementation. `npm test` inherited `PI_STAGE_RUNNER_CHILD=1`, which disabled user-context hooks in tests that exercise parent Pi behavior. `env -u PI_STAGE_RUNNER_CHILD npm test` passed (469 passed, 4 skipped), and `npm run typecheck` passed. `appendRunEvent()` also uses `O_NONBLOCK` so a FIFO cannot block `openSync()` before `fstatSync()` checks the descriptor.

### Task 2: Wire `events.jsonl` and live `recovery` metadata in `supervise()`
**Delivers:** `supervise()` mirrors `recovery` (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) in `state.json` during recovery (clearing in `finally` unless `isUncertain()` is true) and appends file-only `schemaVersion: 1` lifecycle records to `events.jsonl` best-effort, verified by integration tests.
**Blocked by:** Task 1
**Traces to:** Requirement: `state.json` recovery metadata and `events.jsonl` NDJSON log
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_fixtures/rex.mjs`

- [x] Add failing integration assertions in `_integration.test.ts` (and a gated `events` branch in `_fixtures/rex.mjs` for `FAIL === "recover-cancel"` that prints one `session_event` / `block_event` `program_status_changed` line with `id: ""`, `state: "working"`, `block_id: "block:fixture-recovery"`, `creator_name: "com.superlogical.terminal"` and stays alive up to a 30-second self-exit deadline until `SIGTERM`) verifying: (1) a completed full run writes `0o600` `events.jsonl` starting with `run-start`, including `phase`, `stage-accepted`, `resume-checkpoint`, and `published`, and ending with `run-end` (`status: "completed"`, `resume: null`), (2) `recover-cancel` polls `state.json` with a bound until `recovery.working === true`, asserts `recovery.blockId === "block:fixture-recovery"` and `recovery.failureFile`, then asserts `state.json.recovery` is cleared after cancel and `events.jsonl` contains exactly one `recovery-opened`, a `recovery-status`, and final `run-end`, (3) `recover-cancel-identity` retains `state.json.recovery` with `blockId: "block:fixture-recovery"` while `recover-uncertain` retains `state.json.recovery` without `blockId` and emits no `recovery-opened`, and both end `events.jsonl` with `run-end` (`status: "uncertain"`), and (4) an `events-unwritable` scenario pre-creating `events.jsonl` as a directory on `run-start` completes without error.
- [x] Update `supervise()` and `recoverStage()` in `_runner.ts` to add a best-effort `emitEvent()` helper stamping `schemaVersion: 1`, `ts`, and `runId` and calling `appendRunEvent()` (file-only, not routed to `RunnerEvent`), write initial `updateState({ phase: "recovery", recovery: { stage, failureFile, attemptDir } })` at the existing `phase({ phase: "recovery", ... })` call (`_runner.ts:578`) with the `try`/`finally` starting immediately after that write, wrap `owner` (calling original `owner(state)` first and propagating errors, then mirroring `state.block` into `state.json` best-effort and emitting `recovery-opened` once) and `onStatus` (calling `o.onEvent` first, then guarding the best-effort mirror of `working` only when `state.recovery` exists and emitting `recovery-status`), clear `recovery` in `finally` around `await recovery(...)` unless `isUncertain()` is true (best-effort when `recovery()` rejected, propagating when `recovery()` resolved), and emit `run-start`, `phase`, `stage-accepted`, `published`, `resume-checkpoint`, and terminal `run-end` (as the very last record in the outer `finally` after `finalizeRun()` and the resume decision, with `status: "stopped"` if `finalizeRun()` throws on the success path, and `resume: <runId> | null`) per the record table.
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all unit, integration, and typecheck checks to pass.
- [x] Commit with `feat(stage-runner): emit events.jsonl and recovery pane metadata in state.json`.

Before implementation, the focused suite failed on the missing log and recovery metadata. The unwritable-path case passed because the old runner did not write a log. The first candidate run exposed a fixture assertion that compared macOS temp path aliases; the assertion now checks the canonical path that the runner records. With `PI_STAGE_RUNNER_CHILD` unset, `npm test` passed (469 passed, 4 skipped), `npm run test:integration` passed (153 stage-runner tests and 6 Worktrunk tests), and `npm run typecheck` passed. The fixture routes publication to a local bare repository and does not validate live Rex delivery.

### Task 3: Document event-driven supervision in `README.md` and run final verification
**Delivers:** Updated `README.md` documenting the `events.jsonl` record table, `state.json` `recovery` metadata, and OSC 7501 `[<runId>]` correlation, plus full `npm run test:all` and explicit `chezmoi diff` verification.
**Blocked by:** Tasks 1-2
**Traces to:** All acceptance criteria
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`

- [x] Update `dot_pi/agent/exact_extensions/stage-runner/README.md` (`Start or cancel a run`, `Recover in the Rex split`, `Investigate a retained lock`, and `Module reference` for `_state.ts`) to document the `events.jsonl` record table (including supervisor fallback for missing `run-end` after a crash/`SIGKILL` and ignoring a partial trailing line), `state.json` `recovery` metadata (`blockId`, `failureFile`, `working`, retained on uncertain stops), and OSC 7501 `[<runId>]` correlation for event-driven supervisors (no `dot_pi/agent/AGENTS.md` change needed because `AGENTS.md` summarizes only the high-level lifecycle commands). A failing unit test is not practical for prose documentation; validation uses `npm run test:all` and explicit `chezmoi diff`.
- [x] Run `cd dot_pi/agent && npm run test:all`; expect all unit, integration, typecheck, and smoke checks to pass.
- [x] Run `chezmoi --source "$(git rev-parse --show-toplevel)" diff ~/.pi/agent/extensions/stage-runner/_state.ts ~/.pi/agent/extensions/stage-runner/_state.test.ts ~/.pi/agent/extensions/stage-runner/_runner.ts ~/.pi/agent/extensions/stage-runner/index.ts ~/.pi/agent/extensions/stage-runner/_runner.test.ts ~/.pi/agent/extensions/stage-runner/_integration.test.ts ~/.pi/agent/extensions/stage-runner/_fixtures/rex.mjs ~/.pi/agent/extensions/stage-runner/README.md` and verify every changed target matches the source edits.
- [x] Confirm `git diff --check origin/main...HEAD` exits 0 with no whitespace or conflict markers.
- [x] Commit docs/verification ledger updates with `docs(stage-runner): document structured events and recovery metadata`.

`env -u PI_STAGE_RUNNER_CHILD npm run test:all` passed: 469 fast tests passed, 4 skipped, 159 integration tests passed, and typecheck and the installed Pi offline smoke check passed. Explicit `chezmoi diff` covered all eight changed targets. `chezmoi cat` and `cmp` confirmed that all eight rendered files match the changed source files exactly. The repository and `dot_pi/agent/` guidance already cover lifecycle execution and validation; no `AGENTS.md` edit was needed. Live Rex observation remains pending after independent verification and authorized rollout. No apply or remote publication ran in this stage.

Note: Keep temporary `dot_pi/agent/node_modules` installed until independent `/verify` completes, then remove it before final closeout.

## Learning candidates
- 2026-12-02: In a managed child, Pi tests that exercise parent behavior can inherit `PI_STAGE_RUNNER_CHILD=1`. Use `env -u PI_STAGE_RUNNER_CHILD npm test` so each test controls the child flag — evidence: `dot_pi/agent/exact_extensions/user-context.test.mjs` failed in five cases with the inherited flag and passed with it unset.

## Post-publication validation
- **Live event-driven supervision observation:** After independent `/verify`, apply only the reviewed targets with `chezmoi --source "$PWD" apply ~/.pi/agent/extensions/stage-runner/{_state.ts,_state.test.ts,_runner.ts,index.ts,_runner.test.ts,_integration.test.ts,_fixtures/rex.mjs,README.md}`, restart Pi in Rex, and observe a `/stage-runner` run via `rex events -s "$REX_BLOCK" --json`. Owner: `@maruina`. Trigger: after `/verify` passes and targets are applied, before relying on event-driven external supervisors. Expected evidence: OSC 7501 `program_status_changed` records carry `[<runId>]`, and `~/.pi/agent/lifecycle-runs/<runId>/events.jsonl` records `0o600` NDJSON transitions ending with `run-end`. Gates: adopting event-driven external supervision scripts.
