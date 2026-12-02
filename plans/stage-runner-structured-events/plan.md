# Stage Runner Structured Event Delivery Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give external supervisors event-driven visibility into `/stage-runner` runs without terminal scraping or `rex block ls` guessing by recording recovery pane metadata in `state.json`, appending structured NDJSON records to `events.jsonl`, and correlating OSC 7501 `program_status` messages with `runId`.
**Smallest user-feedback slice:** Extend `RunState` in `_state.ts` with optional `recovery` metadata (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) and `appendRunEvent()` (`events.jsonl`), populate them from `supervise()` during lifecycle and recovery transitions, correlate OSC 7501 `msg` with `[<runId>]` in `index.ts`, and document the supervision contract in `README.md`.
**Out of Scope:** Adding custom Rex IPC event types outside OSC 7501 `program_status`. Emitting `events.jsonl` or `state.json` from `/stage-runner-design` or `/arp-review` (deferred to a follow-up if needed). Changing `readCheckpoint()` resume semantics or the `verdict-<head>` invalidation contract.
**Architecture:** Extend leaf module `dot_pi/agent/exact_extensions/stage-runner/_state.ts` (zero new upward imports) with `RecoveryState` validation in `readRunState()` and a bounded `appendRunEvent(dir, record)` helper writing `0o600` NDJSON lines to `events.jsonl`. In `supervise()` (`_runner.ts`), write `phase: "recovery"` and `recovery` metadata to `state.json` when entering `recoverStage()`, update `recovery.blockId` via a wrapper around `owner` when Rex creates the split, update `recovery.working` on `onStatus`, clear `recovery` on recovery exit, and append structured records to `events.jsonl` (best-effort so advisory log writes never abort a run or mask a primary error). In `index.ts`, extend `rexActivity()` with `setRunId(runId | undefined)` (cleared on `runExclusive` exit) so OSC 7501 `msg` appends ` [<runId>]` when a run ID is active while remaining backward-compatible when unset.
**Tech Stack:** TypeScript (Node.js ESM), Node `node:test`, Pi Coding Agent extension API, OSC 7501 / Rex `program_status`, chezmoi.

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
| State & event log leaf module | `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_state.test.ts` | Add optional `recovery` (`RecoveryState`) to `RunState` + validation in `readRunState()`; add `RunEventRecord` and `appendRunEvent(dir, record)` writing `0o600` NDJSON to `events.jsonl` | `npm test` + `npm run typecheck` |
| Runner recovery & event emission | `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts` | Persist `phase: "recovery"` and `recovery` (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) in `state.json` via `owner`/`onStatus` wrappers and clear on exit; append lifecycle records to `events.jsonl` best-effort | `npm run test:integration` |
| OSC 7501 `runId` correlation | `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts` | Add `setRunId(runId?: string)` to `rexActivity()` so OSC 7501 `msg` includes `[<runId>]` when set (preserving existing output when unset); wire `run-start` and `finally` cleanup in `runExclusive()` | `npm test` |
| Documentation | `dot_pi/agent/exact_extensions/stage-runner/README.md` | Document `events.jsonl`, `state.json` `recovery` fields, and OSC 7501 `[<runId>]` correlation for event-driven supervision | `npm test` + explicit `chezmoi diff` |

### Key Decisions
- **User-approved scope (source of truth, 2026-12-02):** Third and final PR of the user-approved 3-PR sequence (following `#247` model flags and `#248` `state.json` + multi-phase resume).
- **Backward-compatible `rexActivity()` API:** `rexActivity(write)` keeps its existing signature and adds `setRunId(runId?: string)`. When `runId` is unset, OSC 7501 `msg` is unchanged so all existing `_runner.test.ts` assertions remain valid. When `runId` is set (on `run-start`), non-clear status messages append ` [${runId}]` (if not already present in `msg`), staying within the 2,048-byte OSC 7501 `msg` cap.
- **`events.jsonl` is strictly advisory (best-effort):** `appendRunEvent()` writes private `0o600` NDJSON lines (`{ ts, type, ... }`, capped at 16 KiB per line) inside the `0o700` run directory. In `supervise()`, `emitEvent()` catches and ignores `appendRunEvent()` failures so advisory logging can never abort a stage, trigger recovery, or mask a primary error.
- **`recovery` metadata in `state.json` stays transient:** `recovery` is set when entering `recoverStage()`, updated with `blockId` when `owner(state)` receives `state.block`, updated with `working` on `onStatus`, and deleted (`undefined`) as soon as `recovery()` returns. `readCheckpoint()` ignores `recovery` (it is purely operational metadata).

### Implementation Constraints
- Edit only chezmoi source files under `dot_pi/agent/`.
- Zero circular imports among `dot_pi/agent/exact_extensions/stage-runner/*.ts` (enforced by `_runner.test.ts`).
- `events.jsonl` must use mode `0o600` (`O_NOFOLLOW` safe inside the `0o700` run directory) and never log tokens, credentials, or raw diffs.
- Run `npm ci --ignore-scripts` in `dot_pi/agent/` before running tests; keep `dot_pi/agent/node_modules` installed until independent `/verify` completes.

### Security and Observability Requirements
- `events.jsonl` records only bounded metadata (`ts`, `type`, `phase`, `stage`, `attempt`, `head`, `blockId`, `failureFile`, `attemptDir`, `working`, `url`, `number`, `status`, `outcome` truncated via `safe()`), never credentials or raw transcripts.
- `readRunState()` validates `recovery` strictly when present (`stage` in `["execute", "simplify", "verify"]`, `blockId` matching `/^block:[\w-]+$/` when present, `failureFile`/`attemptDir` absolute paths without control chars, `working` boolean when present).

### Failure Modes to Handle
- **Advisory `events.jsonl` write fails (e.g. unwritable directory or oversized line):** `supervise()` catches and ignores the error so the run continues normally and primary errors are never masked.
- **`recovery` metadata write during `owner(state)` or `onStatus`:** Wrapped best-effort (never interrupts `owner(state)` lock ownership updates or Rex status watching).
- **Run exits or is canceled:** `runExclusive()` clears `activity.setRunId(undefined)` in `finally` so subsequent commands or `clear` records never carry a stale `runId`.

### Rollout and Rollback
- **Owner:** `@maruina`
- **Rollout:** Run `npm run test:all`, verify explicit `chezmoi diff`, apply reviewed targets, restart Pi, run `/stage-runner-doctor`.
- **Rollback:** Revert the PR commit on `main`, reapply explicit targets, and restart Pi. Existing `state.json` files without `recovery` remain valid.

### Test Strategy
- **Unit seam (`npm test`):** `_state.test.ts` tests `readRunState()` with valid and invalid `recovery` objects and `appendRunEvent()` (`0o600` mode, valid NDJSON lines, oversized-line rejection). `_runner.test.ts` tests `rexActivity()` with `setRunId()` appending `[<runId>]`, avoiding duplicate `[<runId>]` when `msg` already contains it, and clearing on `setRunId(undefined)`.
- **Integration seam (`npm run test:integration`):** `_integration.test.ts` verifies: (1) a full run writes `0o600` `events.jsonl` containing `run-start`, `phase`, `stage-accepted`, `published`, and `run-end` NDJSON records in order, and (2) a recovery run records `phase: "recovery"` and `recovery: { stage, blockId, failureFile, attemptDir }` in `state.json` (and `recovery-opened` in `events.jsonl`) while recovery is active and clears `recovery` after recovery completes.
- **Full gate (`npm run test:all`):** Unit, integration, typecheck, and smoke checks.

### Validation Limits
- Integration tests use fixture Rex/Pi scripts rather than a live Rex server (accepted existing limit; OSC 7501 emission is verified by unit tests in `_runner.test.ts` and live observation on the next Rex run).

## Acceptance Criteria
### Requirement: `state.json` recovery metadata and `events.jsonl` NDJSON log
The system SHALL record active recovery pane metadata (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) in `state.json` while a Recovery pane is active (clearing it on exit) and append `0o600` NDJSON lifecycle records to `events.jsonl`.

#### Scenario: Full run writes structured `events.jsonl`
- GIVEN an unstarted plan run through `/stage-runner`
- WHEN the run completes through `execute`, `simplify`, `verify`, and `publish`
- THEN `events.jsonl` exists with mode `0o600` and contains valid JSON lines in chronological order for `run-start`, `phase`, `stage-accepted`, `published`, and `run-end`

#### Scenario: Recovery run exposes `blockId` and `failureFile` in `state.json` and `events.jsonl`
- GIVEN a stage failure that opens a Rex Recovery pane with block ID `block:rec-1`
- WHEN the Recovery pane is active and then exits cleanly
- THEN `events.jsonl` records a `recovery-opened` event with `blockId: "block:rec-1"` and `failureFile`, `state.json` holds `phase: "recovery"` and `recovery.blockId === "block:rec-1"` while active, and `state.json.recovery` is cleared after recovery completes

#### Scenario: Negative — invalid `recovery` metadata fails `readRunState()` and advisory `events.jsonl` failure does not abort a run
- GIVEN a `state.json` with an invalid `recovery.blockId` (not matching `/^block:[\w-]+$/`) or non-absolute `recovery.failureFile`
- WHEN `readRunState()` reads it
- THEN it throws `"Invalid state.json schema"`; and when `appendRunEvent()` fails during a run, the run completes without error

### Requirement: OSC 7501 `runId` correlation
The system SHALL include `[<runId>]` in OSC 7501 `program_status` messages whenever a run ID is active, without breaking existing callers that omit `runId`.

#### Scenario: `rexActivity` appends `[<runId>]` when active and omits it when cleared
- GIVEN `rexActivity(write)`
- WHEN `setRunId("run-123-...")` is called before `phase("execute")` and `recovery("Fix...")`, and later `setRunId(undefined)` is called
- THEN the encoded `msg` contains `[run-123-...]` while active, does not duplicate `runId` when `msg` already includes it, and omits `[run-...]` after `setRunId(undefined)`

#### Scenario: Negative — `clear` record never carries `msg` or `runId`
- GIVEN `rexActivity(write)` with an active `runId`
- WHEN `end("clear")` is called
- THEN the emitted sequence is `\x1b]7501;state=clear:id=stage-runner\x1b\\`

## Execution Plan
### Task 1: Add `RecoveryState` and `appendRunEvent()` in `_state.ts` and OSC 7501 `setRunId()` in `index.ts`
**Delivers:** Validated `recovery` field in `RunState`, `0o600` NDJSON `appendRunEvent()` in `_state.ts`, and backward-compatible `setRunId()` in `rexActivity()` (`index.ts`), with unit tests in `_state.test.ts` and `_runner.test.ts`.
**Blocked by:** None
**Traces to:** Requirement: `state.json` recovery metadata and `events.jsonl` NDJSON log; Requirement: OSC 7501 `runId` correlation
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_state.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [ ] Install dependencies in `dot_pi/agent/` with `npm ci --ignore-scripts` if `dot_pi/agent/node_modules` is absent.
- [ ] Add failing unit tests in `_state.test.ts` (valid/invalid `recovery` field in `readRunState()`, `appendRunEvent()` writing `0o600` NDJSON lines and rejecting oversized lines) and `_runner.test.ts` (`rexActivity().setRunId()` appending `[<runId>]`, avoiding duplication when `msg` already includes `runId`, clearing on `setRunId(undefined)`, and leaving `clear` unchanged).
- [ ] Update `_state.ts` with `RecoveryState`, `RunEventRecord`, `recovery` validation in `readRunState()`, and `appendRunEvent(dir, record)` (mode `0o600`, max 16 KiB per line).
- [ ] Update `rexActivity()` and `runExclusive()` in `index.ts` to add `setRunId(runId?: string)`, set it on `event.type === "run-start"`, and clear it in `finally`.
- [ ] Run `cd dot_pi/agent && npm test && npm run typecheck`; expect all unit tests, cycle check, and typecheck to pass.
- [ ] Commit with `feat(stage-runner): add recovery state schema, events.jsonl, and OSC runId correlation`.

### Task 2: Wire `events.jsonl` and live `recovery` metadata in `supervise()`
**Delivers:** `supervise()` writes `phase: "recovery"` and `recovery` (`stage`, `blockId`, `failureFile`, `attemptDir`, `working`) to `state.json` during recovery (clearing on exit) and appends structured lifecycle records to `events.jsonl` best-effort, verified by integration tests.
**Blocked by:** Task 1
**Traces to:** Requirement: `state.json` recovery metadata and `events.jsonl` NDJSON log
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [ ] Add failing integration assertions in `_integration.test.ts` verifying: (1) a completed full run writes `0o600` `events.jsonl` containing `run-start`, `phase`, `stage-accepted`, `published`, and `run-end` records, and (2) a recovery run records `recovery-opened` (with `blockId` and `failureFile`) in `events.jsonl`, persists `recovery` in `state.json` while active, and clears `recovery` after recovery completes.
- [ ] Update `supervise()` and `recoverStage()` in `_runner.ts` to add a best-effort `emitEvent()` helper calling `appendRunEvent()`, wrap `owner` and `onStatus` passed to `recovery()` so `state.json` records `phase: "recovery"`, `recovery.blockId`, and `recovery.working` and clears `recovery` on exit, and emit `run-start`, `phase`, `recovery-opened`, `recovery-status`, `stage-accepted`, `published`, `resume-checkpoint`, and `run-end` records.
- [ ] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all unit, integration, and typecheck checks to pass.
- [ ] Commit with `feat(stage-runner): emit events.jsonl and recovery pane metadata in state.json`.

### Task 3: Document event-driven supervision in `README.md` and run final verification
**Delivers:** Updated `README.md` documenting `events.jsonl`, `state.json` `recovery` metadata, and OSC 7501 `[<runId>]` correlation, plus full `npm run test:all` and explicit `chezmoi diff` verification.
**Blocked by:** Tasks 1-2
**Traces to:** All acceptance criteria
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`

- [ ] Update `dot_pi/agent/exact_extensions/stage-runner/README.md` (`Start or cancel a run` and `Investigate a retained lock`) to document `events.jsonl`, `state.json` `recovery` metadata (`blockId`, `failureFile`, `working`), and OSC 7501 `[<runId>]` correlation for event-driven supervisors. A failing unit test is not practical for prose documentation; validation uses `lifecycle-prompts.test.mjs` and explicit `chezmoi diff`.
- [ ] Run `cd dot_pi/agent && npm run test:all`; expect all unit, integration, typecheck, and smoke checks to pass.
- [ ] Run `chezmoi --source "$(git rev-parse --show-toplevel)" diff ~/.pi/agent/extensions/stage-runner/_state.ts ~/.pi/agent/extensions/stage-runner/_state.test.ts ~/.pi/agent/extensions/stage-runner/_runner.ts ~/.pi/agent/extensions/stage-runner/index.ts ~/.pi/agent/extensions/stage-runner/_runner.test.ts ~/.pi/agent/extensions/stage-runner/_integration.test.ts ~/.pi/agent/extensions/stage-runner/README.md` and verify every changed target matches the source edits.
- [ ] Confirm `git diff --check origin/main...HEAD` exits 0 with no whitespace or conflict markers.
- [ ] Commit docs/verification ledger updates with `docs(stage-runner): document structured events and recovery metadata`.

Note: Keep temporary `dot_pi/agent/node_modules` installed until independent `/verify` completes, then remove it before final closeout.

## Post-publication validation
- **Live event-driven supervision observation:** After independent `/verify`, apply reviewed targets with `chezmoi --source "$PWD" apply`, restart Pi in Rex, and observe the next `/stage-runner` run via `rex events -s "$REX_BLOCK" --json`. Owner: `@maruina`. Trigger: after `/verify` passes and targets are applied. Expected evidence: OSC 7501 `program_status_changed` records carry `[<runId>]`, and `~/.pi/agent/lifecycle-runs/<runId>/events.jsonl` records `0o600` NDJSON transitions. Gates: operational sign-off on event-driven supervision.
