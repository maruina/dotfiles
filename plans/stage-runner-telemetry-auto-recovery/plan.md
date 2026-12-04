# Stage Runner Live Telemetry and Automatic Recovery Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add live per-child liveness telemetry with separated agent and recovery timers to Stage Runner, and run bounded headless recovery before falling back to an interactive Rex recovery pane without redundant post-recovery confirmation.
**Out of Scope:** Auto-killing an interactive Rex recovery pane when it becomes idle; adding new external metrics backends or JSON state files on disk; changing publication confirmation gates or ARP settlement rules; changing `/stage-runner-resume` checkpoint eligibility.
**Skills loaded and used:** skill-loader, learning-lookup, chezmoi, write, feature-worktree

## Context and Learning Lookup
In `run-1796380333080-60239fa8-a67d-4653-a7d1-4fe4f60960a5`, `execute[2]` ran for 52 minutes, finished its tests, and hit four `Connection error.: getaddrinfo ENOTFOUND ai-gateway.us1.ddbuild.io` errors over 14 seconds. Pi exited without calling `submit_stage_handoff`, so `runExecuteStage` opened an interactive Rex recovery pane that sat idle for 60 minutes until the operator typed `retry`. Two gaps compounded that delay:
- While a child runs, `phaseDisplay` in `dot_pi/agent/exact_extensions/_shared/stage-ui.ts` shows only the phase name, elapsed wall time, skills, and committed task count. It does not show turn count, active tool, or time since the last NDJSON event, and it folds recovery wait time into the same summary totals. Failed and recovered attempts also record `0.0s, 0 turns` in SQLite.
- On `verify` `BLOCKED` or verify failure, `handleRecovery` opens an interactive Rex pane with a repair prompt (`freshWriter: true`), so Pi performs the fix autonomously and then sits idle until the operator exits Pi. On `execute` and `simplify` failures, only `WallTimeoutError` gets a 1× headless resume; transient connection errors and missing handoffs immediately open an interactive pane, and closing that pane triggers an extra `Accept recovered writer?` modal even after every Git, plan, and provenance invariant passes.

`learning-lookup` queried `Datadog/Learnings.md` for `stage-runner`, `recovery`, `pi-child`, `telemetry`, and `timeout`. The three matched sections covered AWS static stability and Kubernetes pod `resolv.conf`, with no Stage Runner guidance.

## Affected Components and Key Decisions
- `dot_pi/agent/exact_extensions/_shared/pi-child.ts`: Extend `runChild` to track live activity (`turn`, active tool name + start time, `lastEventAt`, `lastError`) from existing `--mode json` NDJSON events, emit a throttled `onActivity` callback, and attach attempt telemetry (`turns`, `elapsedMs`, `sessionId`, `sessionFile`, `stderrTail`, `lastError`, `resumable`) on both success and failure so callers can persist timing and detect transient errors.
- `dot_pi/agent/exact_extensions/_shared/stage-ui.ts`: Add a typed `activity` `EngineEvent`. Render a live activity row in `phaseDisplay` with a stall indicator when silence exceeds a threshold. Track `recovery` active vs idle time from `recovery-status` events and report **agent time** separately from **recovery wait time** in the widget and final summary.
- `dot_pi/agent/exact_extensions/stage-runner/store.ts`: Add idempotent `ALTER TABLE attempts ADD COLUMN last_activity TEXT` migration on open, add `updateAttemptProgress`, preserve `turns`/`elapsedMs` across failed and recovered attempts, and display live progress and `last_activity` for `running` attempts in `formatRunInspection`.
- `dot_pi/agent/exact_extensions/_shared/handoff.ts`: Add a `"repair"` `HandoffStage` (same `status: "success" | "blocked"` schema as `WriterHandoff`) for headless post-verify repair so repair attempts do not overload `execute` slice progress rules.
- `dot_pi/agent/exact_extensions/stage-runner/engine.ts` and `stage-runner/index.ts`:
  - Wire `onActivity` and periodic `updateAttemptProgress` into `stage-runner/engine.ts` (and `onActivity` into `plan-review/runner.ts` and `arp-review/runner.ts`, which share `runChild` and `phaseDisplay`).
  - Before opening an interactive Rex pane on `verify` failure (`BLOCKED` or post-snapshot verify error within the 3-verify budget and not `pendingArp`), run **1 headless repair child** via `runChild` with the `execute` model and `handoffStage: "repair"`. On success with a clean tree, descendant `HEAD` (`head !== prevHead`), and verified non-verifier writer provenance, loop straight back to `verify`. On failure, `blocked`, or no new commit, fall back to the interactive Rex recovery pane.
  - Extend the existing guarded 1× headless session resume in `runExecuteStage` (and add the same bounded 1× resume to `runSimplifyStage`) to cover transient connection/gateway errors and clean exits missing `submit_stage_handoff` on a resumable session, with a short configurable backoff (`retryBackoffMs`, default `15_000`) before falling back to an interactive Rex pane.
  - Remove the redundant `Accept recovered writer?` modal (`approve` callback) from `handleRecovery`, `EngineOptions`, and `stage-runner/index.ts` because `handleRecovery` already enforces clean worktree, descendant `HEAD`, committed plan progress (for `execute`), and non-verifier writer provenance, and publication retains its own explicit confirmation gate.
- **Rejected alternative — auto-closing interactive Rex panes on `working: false`:** Auto-closing would save manual closes when a prompt finishes, but Pi emits `working: false` whenever it waits for operator input between turns (including immediately after opening an idle execute-recovery pane). Running automatic repairs and retries headlessly via `runChild` solves the root cause safely and reserves interactive Rex panes for cases that require human input.

## Constraints, Risks, and Observability
- **Single-writer SQLite:** Only the parent process writes to `~/.pi/agent/stage-runner.db`. The `last_activity` schema addition must be idempotent (`PRAGMA table_info(attempts)`) so existing databases upgrade in place without losing history.
- **No stage branching in `runChild`:** Keep `runChild` stage-agnostic; telemetry and retry metadata come solely from the generic NDJSON stream and `ChildSpec` callbacks.
- **Bounded retries:** At most 1 headless resume per `execute`/`simplify` attempt and at most 1 headless repair per failed `verify` attempt (still bounded by the existing 3-verify cap). Backoff must be abortable via `ctx.signal`.
- **Verifier independence:** Headless repair must enforce the same session `.jsonl` model provenance check as `handleRecovery` (rejecting any session that used the verifier model and recording all writer models in `run.writers`).
- **Observability:** Live status appears in the Pi widget (`phaseDisplay`), persisted progress appears in `/stage-runner-inspect` and `stage_runner_inspect`, and headless repair/resume attempts appear as explicit rows in `attempts` and events in `events`.

## Slices and Tasks

### Slice 1: Live child telemetry, stuck visibility, and accurate timing

### Task 1: Emit live child activity and failure telemetry from `runChild`
- [ ] In `dot_pi/agent/exact_extensions/_shared/pi-child.ts`, define a `ChildActivity` type (`turn`, `activeTool?: { name: string; startedAt: number }`, `lastEventAt: number`, `lastError?: string`) and optional `onActivity?: (activity: ChildActivity) => void` on `ChildSpec`.
- [ ] Track `turn`, active tool start/end (supporting overlapping tool calls by `toolCallId` and reporting the oldest running tool), `lastEventAt`, and assistant `message_end` error strings (`stopReason === "error"` / `errorMessage`) inside `runChild`. Invoke `onActivity` on state transitions (`turn_start`, `turn_end`, `tool_execution_start`, `tool_execution_end`, error retry) and clear active tool state on exit.
- [ ] Export a structured `ChildRunError` (or enrich `WallTimeoutError` and general child failure errors) carrying `sessionId`, `sessionFile`, `turns`, `elapsedMs`, `stderrTail`, `lastError`, and `transientError: boolean` (true when the stream recorded a connection/gateway/transport error such as `ENOTFOUND`, `ECONNRESET`, `ETIMEDOUT`, `fetch failed`, `429`, or `5xx` on `stopReason === "error"`), so callers can both persist accurate failure timing and classify retryable failures without scraping prose.
- [ ] Add unit tests in `dot_pi/agent/exact_extensions/_shared/pi-child.test.ts` verifying `onActivity` transitions (tool start/end, turn increment, error retry) and verifying that failed/timed-out runs report accurate `turns`, `elapsedMs`, `sessionId`, and `transientError`.

**Acceptance criteria:**
- `[local]` `runChild` emits `onActivity` updates as NDJSON `turn_start`, `tool_execution_start`, `tool_execution_end`, `turn_end`, and assistant error events arrive.
- `[local]` When a child fails or hits wall/idle timeout after N turns, the thrown error exposes `turns === N`, `elapsedMs > 0`, `sessionId`, and `transientError` accurately for both transient network errors and non-transient exits.

### Task 2: Show live activity, stall warnings, and separated agent vs recovery timing in `phaseDisplay`
- [ ] In `dot_pi/agent/exact_extensions/_shared/stage-ui.ts`, add `{ type: "activity"; turn: number; tool?: string; toolStartedAt?: number; lastEventAt: number; lastError?: string }` (and clear activity on phase transitions) to `EngineEvent`.
- [ ] Update `phaseDisplay` to render a compact activity line while a non-recovery phase is active, e.g. `turn 4 · running bash (00:45) · last event 5s ago` or `turn 4 · waiting on model (00:30)`, appending `[stalled?]` when silence exceeds configurable thresholds (default: 120s since `lastEventAt` or 180s in a single tool call) and showing a truncated `lastError` when retrying after an assistant error.
- [ ] Track recovery time separately from agent phase time in `phaseDisplay` (splitting `recovery` into active vs idle wait using `recovery-status` `working` boolean events) so the widget header and final `finish()` summary show agent totals distinct from recovery wait time (e.g., `agent 12:30 (execute 10:00 · verify 02:30) | recovery 05:10 (active 01:05 · wait 04:05)`).
- [ ] Wire `onActivity` from `runChild` to `EngineEvent` in `dot_pi/agent/exact_extensions/stage-runner/engine.ts`, `dot_pi/agent/exact_extensions/plan-review/runner.ts`, and `dot_pi/agent/exact_extensions/arp-review/runner.ts`.
- [ ] Add unit tests in `dot_pi/agent/exact_extensions/stage-runner/index.test.ts` covering active tool rendering, waiting-on-model rendering, `[stalled?]` threshold behavior, error retry display, and separated agent vs recovery active/wait summaries using deterministic injected `now()`.

**Acceptance criteria:**
- `[local]` `phaseDisplay` renders the live turn, active tool duration or model-wait duration, and `[stalled?]` once the silence or tool-duration threshold passes.
- `[local]` `phaseDisplay` excludes recovery wait time from agent phase totals and reports recovery active vs wait time distinctly in the final summary.
- `[local]` Existing `plan-review` and `arp-review` suites continue to pass with `onActivity` wired through `EngineEvent`.

### Task 3: Persist live attempt progress and failure/recovery timing in SQLite and inspect output
- [ ] In `dot_pi/agent/exact_extensions/stage-runner/store.ts`, add an idempotent migration in `StageStore` initialization that checks `PRAGMA table_info(attempts)` and executes `ALTER TABLE attempts ADD COLUMN last_activity TEXT` when absent. Include `lastActivity: string | null` on `AttemptRecord`.
- [ ] Add `updateAttemptProgress(attemptId, { turns, elapsedMs, lastActivity })` on `StageStore` and call it on `turn_end` (and throttled activity changes) for running attempts in `stage-runner/engine.ts`.
- [ ] Update failed and recovered `finishAttempt` call sites in `stage-runner/engine.ts` (`runExecuteStage`, `runSimplifyStage`, `runVerifyStage`, `handleRecovery`) to record actual `turns`, `elapsedMs`, `sessionFile`, and `stderrTail` (preserving accumulated pre-recovery `turns`/`elapsedMs` when `handleRecovery` marks an attempt `recovered`).
- [ ] Update `formatRunInspection` in `stage-runner/store.ts` to show live elapsed time (`Date.now() - Date.parse(startedAt)` when `status === "running"` and `elapsedMs === 0`, or persisted `elapsedMs`), `turns`, and `last_activity` for running attempts.
- [ ] Add unit tests in `dot_pi/agent/exact_extensions/stage-runner/store.test.ts` and `dot_pi/agent/exact_extensions/stage-runner/inspect.test.ts` covering schema migration on a pre-existing DB without `last_activity`, `updateAttemptProgress`, failure/recovery timing preservation, and `formatRunInspection` output for a running attempt.

**Acceptance criteria:**
- `[local]` Opening an existing `stage-runner.db` without `attempts.last_activity` upgrades in place without error or data loss.
- `[local]` A running attempt updated via `updateAttemptProgress` displays non-zero turns, elapsed time, and `last_activity` in `stage_runner_inspect` and `/stage-runner-inspect`.
- `[local]` Failed and recovered attempts preserve their recorded `turns` and `elapsedMs` instead of resetting to `0.0s, 0 turns`.

---

### Slice 2: Headless automatic recovery and streamlined interactive handoff

### Task 4: Add headless `"repair"` handoff stage and automatic post-verify repair
- [ ] In `dot_pi/agent/exact_extensions/_shared/handoff.ts`, add `"repair"` to `HandoffStage` with the `WriterHandoff` schema (`status: "success" | "blocked"`, `summary`, and `blocker` when `blocked`), register its TypeBox tool schema in `submit_stage_handoff`, and include `"repair"` in `stageChildExtensions` in `_shared/pi-child.ts` (including LSP). Add schema validation tests in `dot_pi/agent/exact_extensions/_shared/handoff.test.ts`.
- [ ] In `dot_pi/agent/exact_extensions/stage-runner/engine.ts`, implement a standalone `runHeadlessRepair` helper invoked when `runVerifyStage` returns a recoverable verify failure (`BLOCKED` or post-snapshot error, `nextVerifies < 3`, and `!ctx.pendingArp`). Write `failure.txt`, record a `"repair"` attempt in `StageStore`, emit `phase: "fix"`, and spawn `runChild` with `ctx.options.models.execute` and `handoffStage: "repair"`.
- [ ] Validate headless repair output strictly: `handoff.status === "success"`, clean worktree, `head` is a strict descendant of `prevHead` (`head !== prevHead`), branch unchanged, pinned `plan.md` blob unchanged, and saved session `.jsonl` provenance contains no verifier model. When valid, update `writers` and `currentHead`, append a `repair_accepted` event, and advance directly to `"verify"` with no interactive pane.
- [ ] When headless repair fails, returns `blocked`, leaves a dirty tree, or makes no commit, record the failed repair attempt and fall back to the existing interactive Rex recovery pane (`handleRecovery` with `freshWriter: true`).
- [ ] Add integration tests in `dot_pi/agent/exact_extensions/stage-runner/engine.test.ts` covering: (a) verify `BLOCKED` → headless repair commits fix → second verify `VERIFIED` without launching Rex; (b) headless repair returns `blocked` or makes no commit → falls back to Rex recovery pane; (c) headless repair using verifier model or mutating `plan.md` is rejected.

**Acceptance criteria:**
- `[local]` A `verify` `BLOCKED` outcome followed by a valid headless repair commit loops back to `verify` and completes without invoking `rex` or prompting the operator.
- `[local]` A failed, `blocked`, dirty, or no-op headless repair falls back to the interactive Rex recovery pane with `failure.txt` populated.
- `[local]` Headless repair enforces verifier-model independence and plan-blob immutability identically to interactive recovery.

### Task 5: Extend 1× headless session resume to transient execute/simplify failures and drop redundant interactive recovery approval
- [ ] In `dot_pi/agent/exact_extensions/stage-runner/engine.ts`, extract the guarded 1× session-resume logic from `runExecuteStage` into a shared helper `tryAutoResumeStage` used by both `runExecuteStage` and `runSimplifyStage`.
- [ ] Trigger `tryAutoResumeStage` at most once per attempt on: (a) `WallTimeoutError` (existing behavior, zero backoff), (b) a `ChildRunError` with `transientError === true` and a resumable saved session (after abortable `retryBackoffMs`, default `15_000`), or (c) a clean child exit missing `submit_stage_handoff` when a resumable saved session exists (after short or zero backoff, instructing the child to finish/verify its work and call `submit_stage_handoff`). Always enforce the existing provenance, lock, branch, and ancestor-HEAD guards before resuming; if the 1× resume fails, fall back to `handleRecovery`.
- [ ] Remove the `approve` callback from `EngineOptions` (`stage-runner/engine.ts`) and `stage-runner/index.ts`, and remove the `Accept recovered writer?` confirmation gate in `handleRecovery` while retaining every invariant check (`assertClean`, `readSessionInfo` + non-verifier provenance, `isAncestor`, and committed task progress for `execute`).
- [ ] Update existing tests in `dot_pi/agent/exact_extensions/stage-runner/engine.test.ts` (including the missing-handoff recovery fixture and removal of `approve` from options) and add integration tests covering: (a) transient `ENOTFOUND` error in `execute` auto-resumes headlessly once and succeeds without launching Rex; (b) missing `submit_stage_handoff` auto-resumes once and falls back to Rex if the resume also omits the handoff; (c) interactive recovery pane exit advances automatically without an `approve` prompt once invariants pass, and still rejects missing progress or verifier-model provenance.

**Acceptance criteria:**
- `[local]` A transient connection error (e.g., `ENOTFOUND`) or missing `submit_stage_handoff` in `execute` or `simplify` performs 1 guarded headless resume and advances without opening a Rex pane when the resume succeeds.
- `[local]` When the 1× headless resume fails, Stage Runner falls back to the interactive Rex recovery pane; when the pane exits cleanly with valid commits and provenance, Stage Runner advances without showing `Accept recovered writer?`.
- `[local]` Cancellation (`AbortSignal`) during `retryBackoffMs` aborts cleanly without spawning a resumed child.

### Task 6: Update documentation and run full verification
- [ ] Update `dot_pi/agent/exact_extensions/stage-runner/README.md` to document live child activity telemetry, separated agent vs recovery timing, `attempts.last_activity`, headless post-verify repair (`repair` handoff stage), 1× transient execute/simplify resume, and automatic advancement after clean interactive recovery exit.
- [ ] Update `dot_pi/agent/AGENTS.md` if any Stage Runner lifecycle contract or inspect guidance changes (confirm whether `AGENTS.md` requires edits; update if affected, otherwise note why none apply in the commit).
- [ ] Run the full test suite in `dot_pi/agent/` and verify zero failures and zero type errors.

**Acceptance criteria:**
- `[local]` `dot_pi/agent/exact_extensions/stage-runner/README.md` accurately describes the live telemetry fields, headless recovery flow, and interactive recovery handoff.
- `[local]` `npm run test:all` (unit, integration, typecheck, smoke) passes cleanly in `dot_pi/agent/`.

## Verification Commands
Run from the feature worktree under `dot_pi/agent/` (install dependencies first with `npm ci --ignore-scripts`, then remove `dot_pi/agent/node_modules` after verification):
```bash
cd dot_pi/agent && npm test
cd dot_pi/agent && npm run typecheck
cd dot_pi/agent && npm run test:integration
cd dot_pi/agent && npm run test:all
```

## Post-publication validation
- Apply the merged dotfiles changes to `$HOME` with `chezmoi apply` (owner: operator; trigger: after PR squash-merge; blocks: daily `/stage-runner` usage; expected evidence: clean `chezmoi diff` on `~/.pi/agent/extensions/stage-runner/` and `~/.pi/agent/extensions/_shared/`).
- Observe one real `/stage-runner` run in Rex (owner: operator; trigger: next feature run after apply; blocks: closing out telemetry threshold tuning; expected evidence: live turn/tool row in the Pi widget, accurate non-zero timing in `/stage-runner-inspect`, and separate agent vs recovery totals in the final summary).
