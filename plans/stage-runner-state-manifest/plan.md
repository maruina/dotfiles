# Stage Runner Atomic State Manifest and Multi-Phase Resume Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Persist an atomic `0o600` `state.json` run manifest on every stage transition so `/stage-runner-resume` can resume cleanly at `execute`, `simplify`, or `verify` without directory scanning, while preserving backward compatibility with legacy run bundles.
**Smallest user-feedback slice:** Slice 1 introduces the `_state.ts` leaf module (`RunState`, `writeRunState`, `readRunState`) and writes `state.json` atomically from `supervise()` on every phase, checkpoint, publication, and terminal transition.
**Out of Scope:** Appending structured NDJSON `events.jsonl` or embedding `runId`/recovery pane `block_id` into OSC 7501 events (implemented in the next PR). Resuming after publication or mid-ARP review (once a PR is published, `/arp-review` or manual settlement handles follow-up). Removing legacy `run.json`/`accepted.json`/`completed` files (kept for backward compatibility and existing evidence consumers).
**Architecture:** Add a new leaf module `dot_pi/agent/exact_extensions/stage-runner/_state.ts` (importing only from `_lock.ts` and `../_shared/fs.ts`, preserving the cycle-free import graph). `supervise()` updates `state.json` atomically via `writeAtomicJson(..., { mode: 0o600, trailingNewline: true })` at initialization, startup rebase, phase changes, accepted stage checkpoints, publication, and completion/stop. `readCheckpoint()` prefers `state.json` when present (supporting `nextStage: "execute" | "simplify" | "verify"` and carrying `simplifiedBy` into verifier exclusion and `--simplified-by`) and falls back to legacy `run.json` directory scanning when `state.json` is absent.
**Tech Stack:** TypeScript (Node.js ESM), Node `node:test`, `../_shared/fs.ts` (`writeAtomicJson`), Git CLI, chezmoi.

---

## Skills loaded and used
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Required before planning | Selected matching skills and structured provenance |
| `chezmoi` | `skill-loader` | Affected files live under `dot_pi/agent/` in the chezmoi source tree | Applied chezmoi `_`-prefixed module naming and explicit-target `chezmoi diff` checks |
| `feature-worktree` | `prompt-required` | Required before writing `plan.md` | Created `maruina/stage-runner-state-manifest` from `origin/main` via Worktrunk |
| `write` | `skill-loader` | Drafting durable Markdown plan | Applied direct, concrete prose and exact symbol/file naming |

## Implementation Contract
### Components Affected
| Component | Files | Responsibility | Verification |
|---|---|---|---|
| Atomic state manifest leaf module | `dot_pi/agent/exact_extensions/stage-runner/_state.ts` (new), `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts` | Define `RunState` (`schemaVersion: 1`), `ResumableStage`, `writeRunState(dir, state)`, and `readRunState(dir)` with strict schema/OID/permission validation | `npm test` + `npm run typecheck` |
| Runner state persistence & multi-phase resume | `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts` | Write `state.json` on every transition in `supervise()`; read `state.json` first in `readCheckpoint()` (fallback to legacy scan when absent); support resuming at `execute`, `simplify`, or `verify` with `simplifiedBy` preserved in verifier exclusion and `--simplified-by` | `npm run test:all` |
| Documentation | `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md` | Document `state.json` and multi-phase `/stage-runner-resume` (`execute`, `simplify`, `verify`) | `npm test` + explicit `chezmoi diff` |

### Key Decisions
- **Leaf import order:** `_state.ts` imports only from `_lock.ts` (`evidence`, `evidenceStat`, `objectId`, `runIdPattern`) and `../_shared/fs.ts` (`writeAtomicJson`), and defines its own `StatePhase` string union (or imports no types from `_child.ts`/`_runner.ts`) so the strict cycle-free import graph stays intact.
- **Backward-compatible fallback:** Legacy bundles without `state.json` continue using the existing `run.json` + directory-scan path in `readCheckpoint()` (`nextStage: "execute"`), so existing integration tests (`resume-checkpoint`, `resume-legacy-repeat`) and prior run bundles keep working.
- **No post-publication resume:** `readCheckpoint()` refuses any `state.json` where `published !== undefined` or `reviewedHeads > 0` or `status === "completed"` (unless `lock?.active` is true for live checkpoint verification). Once published, operators use `/arp-review` or manual settlement.
- **Preserve `simplifiedBy` when resuming at `verify`:** When `nextStage === "verify"`, `readCheckpoint()` requires a valid provider-qualified `simplifiedBy`, `index.ts` adds `simplifiedBy` to verifier exclusions, and `supervise()` passes `--simplified-by` using `resume.checkpoint.simplifiedBy` (preserving true provenance even if the user selected a different `--simplify` model on resume).

### Implementation Constraints
- Edit only chezmoi source files under `dot_pi/agent/`.
- Zero circular imports among `dot_pi/agent/exact_extensions/stage-runner/*.ts` (enforced by the static cycle test in `_runner.test.ts`).
- `state.json` must be written atomically with mode `0o600` (`writeAtomicJson`) and read through `evidence()` (`O_NOFOLLOW`, `O_NONBLOCK`, `uid === getuid()`, `!(mode & 0o077)`, `<= 64 KiB`).
- Run `npm ci --ignore-scripts` in `dot_pi/agent/` before running tests; keep `dot_pi/agent/node_modules` installed until independent `/verify` completes.

### Security and Observability Requirements
- `state.json` lives inside the private `0o700` run directory with mode `0o600` and never stores tokens or credentials.
- Every `readCheckpoint()` check still verifies live Git state (`assertCleanBranch`, `HEAD === state.currentHead`, `base:rel === blob`, `ancestor(base, head)`) — `state.json` never bypasses Git integrity checks.

### Failure Modes to Handle
- **Corrupt, oversized, or non-private `state.json`:** `readRunState()` throws a clear validation error rather than silently falling back to legacy directory scanning (fallback happens only when `state.json` is absent).
- **Resuming a completed or published run:** `readCheckpoint()` refuses with an explicit error (`Source run already completed` / `Source run already published`).
- **Resuming at `simplify` or `verify` when plan checkboxes remain unchecked:** `readCheckpoint()` rejects because all execution tasks must be complete before `simplify` or `verify`.
- **Resuming at `verify` with a verifier matching `simplifiedBy`:** Both `index.ts` (`savedWriters`) and `supervise()` reject the dependent verifier.

### Rollout and Rollback
- **Owner:** `@maruina`
- **Rollout:** Run `npm run test:all`, verify explicit `chezmoi diff`, apply reviewed targets, restart Pi, run `/stage-runner-doctor`.
- **Rollback:** Revert the PR commit on `main`, reapply explicit targets, and restart Pi. `_state.ts` is `_`-prefixed so an orphaned copy in `~/.pi/agent/extensions/stage-runner/` is inert if left behind.

### Test Strategy
- **Unit seam (`npm test`):** `_runner.test.ts` tests `writeRunState()`/`readRunState()` (round-trip, `0o600` mode, absent returns `undefined`, corrupt/invalid schema/bad OID/non-private mode throws) and static cycle-free import graph. `_index.test.ts` verifies `handleResumeCommand` excludes `simplifiedBy` from verifier choices.
- **Integration seam (`npm run test:integration`):** `_integration.test.ts` tests `state.json` creation and updates during a full run, resuming at `simplify` after all execute slices complete, resuming at `verify` after `simplify` completes (preserving `--simplified-by` and excluding it from verifier), refusing resume after publication, and preserving legacy `run.json`-only resume.
- **Full gate (`npm run test:all`):** Unit, integration, typecheck, and smoke checks.

### Validation Limits
- Fixture-based integration tests verify Git, Pi child sessions, and `state.json` transitions deterministically, but do not run a live GitHub push or live ARP server (accepted existing limit).

## Acceptance Criteria
### Requirement: Atomic `state.json` run manifest
The system SHALL write a private `0o600` `state.json` (`schemaVersion: 1`) atomically on run initialization, startup rebase, phase transitions, accepted checkpoints, publication, and terminal completion/stop.

#### Scenario: `state.json` reflects completed run state
- GIVEN an unstarted plan run through `/stage-runner`
- WHEN the run completes through `execute`, `simplify`, `verify`, and `publish`
- THEN `state.json` exists with mode `0o600`, `schemaVersion: 1`, `status: "completed"`, `base`, `currentHead`, `writers`, `simplifiedBy`, `published.url`, and `published.head`

#### Scenario: Negative — corrupt or non-private `state.json` fails closed
- GIVEN a run directory containing a `state.json` with invalid `schemaVersion`, invalid OID, or mode `0o644`
- WHEN `readRunState()` reads it
- THEN it throws an error and does not silently fall back to legacy scanning

### Requirement: Multi-phase `/stage-runner-resume` from `state.json`
The system SHALL support resuming a stopped run from `state.json` at `nextStage: "execute"`, `"simplify"`, or `"verify"` while preserving Git integrity checks, writer/simplifier provenance, and legacy bundle fallback.

#### Scenario: Resume at `simplify` after execute completes
- GIVEN a stopped run whose `state.json` has `nextStage: "simplify"`, `status: "stopped"`, `published: undefined`, and a clean worktree at `currentHead` with all plan checkboxes checked
- WHEN `runResume()` runs
- THEN it skips `execute`, starts directly at `simplify`, proceeds to `verify` and `publish`, and preserves all recorded `writers`

#### Scenario: Resume at `verify` after `simplify` completes
- GIVEN a stopped run whose `state.json` has `nextStage: "verify"`, `simplifiedBy: "google/gemini-4-neon"`, `status: "stopped"`, and a clean worktree at `currentHead`
- WHEN `runResume()` runs
- THEN it excludes `google/gemini-4-neon` from verifier selection, skips `execute` and `simplify`, runs `verify` with `--simplified-by 'google/gemini-4-neon'`, and publishes the verified commit

#### Scenario: Negative — resume refuses published runs and unchecked plans at `simplify`/`verify`
- GIVEN a `state.json` with `published` set, or `nextStage: "simplify"` with an unchecked `- [ ]` task remaining in `plan.md`
- WHEN `inspectResume()` validates the checkpoint
- THEN it throws a clear refusal error without modifying the worktree

## Execution Plan
### Slice 1: Atomic `_state.ts` leaf module and state persistence in `supervise()`
### Task 1: Add `_state.ts` and write `state.json` on every transition in `supervise()`
**Delivers:** Leaf module `_state.ts` (`RunState`, `ResumableStage`, `writeRunState`, `readRunState`) with unit tests, wired into `supervise()` to persist `state.json` atomically on every lifecycle transition.
**Blocked by:** None
**Traces to:** Requirement: Atomic `state.json` run manifest
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [ ] Install dependencies in `dot_pi/agent/` with `npm ci --ignore-scripts` if `dot_pi/agent/node_modules` is absent.
- [ ] Add failing unit tests in `_runner.test.ts` covering `writeRunState()`/`readRunState()` (atomic `0o600` write, round-trip read, absent file returns `undefined`, invalid `schemaVersion`/bad OID/invalid `nextStage`/non-private mode throws).
- [ ] Create `dot_pi/agent/exact_extensions/stage-runner/_state.ts` importing only from `_lock.ts` and `../_shared/fs.ts` (zero cycles) with `RunState`, `ResumableStage`, `writeRunState()`, and `readRunState()`.
- [ ] Wire `supervise()` in `_runner.ts` to write `state.json` after `run.json`, after startup rebase, on every phase transition, after each accepted `execute`/`simplify`/`verify` stage, on publication, and on completion or failure.
- [ ] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all tests, cycle check, and typecheck to pass.
- [ ] Commit with `feat(stage-runner): persist atomic state.json run manifest`.

### Slice 2: Multi-phase `/stage-runner-resume`, docs, and final verification
### Task 2: Enable multi-phase resume (`execute`, `simplify`, `verify`) from `state.json` with legacy fallback
**Delivers:** `readCheckpoint()`, `supervise()`, and `index.ts` resume cleanly from `state.json` at `execute`, `simplify`, or `verify` (preserving `simplifiedBy` provenance and legacy bundle fallback), verified by integration tests.
**Blocked by:** Task 1
**Traces to:** Requirement: Multi-phase `/stage-runner-resume` from `state.json`
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`

- [ ] Add failing integration/unit tests in `_integration.test.ts` and `_index.test.ts` covering: resuming from `state.json` at `simplify`, resuming from `state.json` at `verify` (verifying `--simplified-by` and verifier exclusion of `simplifiedBy`), refusing resume when `published` is set or checkboxes remain for `simplify`/`verify`, and verifying legacy `run.json`-only bundles still resume.
- [ ] Update `readCheckpoint()` in `_runner.ts` to read `state.json` via `readRunState(dir)` when present (validating live Git invariants for `execute`, `simplify`, or `verify` and rejecting completed/published runs) and fall back to legacy directory scanning only when `state.json` is absent.
- [ ] Update `supervise()` in `_runner.ts` to start at `resume?.checkpoint.nextStage ?? "execute"`, emit `resume-checkpoint` after accepting `execute` (including transition to `simplify`) and after accepting `simplify` (transition to `verify`), and use `resume.checkpoint.simplifiedBy` when resuming at `verify`.
- [ ] Update `handleResumeCommand` in `index.ts` to include `checkpoint.simplifiedBy` (when present) in `savedWriters` so verifier selection excludes the prior simplifier.
- [ ] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all tests and typecheck to pass.
- [ ] Commit with `feat(stage-runner): support multi-phase resume from state.json`.

### Task 3: Update `README.md` and `AGENTS.md` and run final verification
**Delivers:** Accurate documentation of `state.json` and multi-phase `/stage-runner-resume`, plus full `npm run test:all` and explicit `chezmoi diff` verification.
**Blocked by:** Tasks 1-2
**Traces to:** All acceptance criteria
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [ ] Update `dot_pi/agent/exact_extensions/stage-runner/README.md` (`Resume an interrupted execute run` / `Investigate a retained lock`) and `dot_pi/agent/AGENTS.md` (`Lifecycle`) to document `state.json` and resuming at `execute`, `simplify`, or `verify`. A failing unit test is not practical for prose documentation; validation uses `lifecycle-prompts.test.mjs` and explicit `chezmoi diff`.
- [ ] Run `cd dot_pi/agent && npm run test:all`; expect all unit, integration, typecheck, and smoke checks to pass.
- [ ] Run `chezmoi --source "$(git rev-parse --show-toplevel)" diff ~/.pi/agent/extensions/stage-runner/_state.ts ~/.pi/agent/extensions/stage-runner/_runner.ts ~/.pi/agent/extensions/stage-runner/index.ts ~/.pi/agent/extensions/stage-runner/_runner.test.ts ~/.pi/agent/extensions/stage-runner/_index.test.ts ~/.pi/agent/extensions/stage-runner/_integration.test.ts ~/.pi/agent/extensions/stage-runner/README.md ~/.pi/agent/AGENTS.md` and verify every changed target matches the source edits.
- [ ] Confirm `git diff --check origin/main...HEAD` exits 0 with no whitespace or conflict markers.
- [ ] Commit docs/verification ledger updates with `docs(stage-runner): document state.json and multi-phase resume`.

Note: Keep temporary `dot_pi/agent/node_modules` installed until independent `/verify` completes, then remove it before final closeout.

## Post-publication validation
- **Live `state.json` inspection on next `/stage-runner` run:** After independent `/verify`, apply targets with `chezmoi --source "$PWD" apply`, restart Pi in Rex, and run `/stage-runner` on the next plan (Point 2). Owner: `@maruina`. Trigger: after `/verify` passes and targets are applied. Expected evidence: `~/.pi/agent/lifecycle-runs/<run-id>/state.json` exists with mode `0600` and tracks `phase`, `currentHead`, `writers`, `simplifiedBy`, and `published`. Gates: building structured event supervision on top of `state.json`.
