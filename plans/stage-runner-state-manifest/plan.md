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

## Implementation Contract
### Components Affected
| Component | Files | Responsibility | Verification |
|---|---|---|---|
| Atomic state manifest leaf module | `dot_pi/agent/exact_extensions/stage-runner/_state.ts` (new), `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts` | Define `RunState` (`schemaVersion: 1`), `ResumableStage`, `StateStatus`, `writeRunState(dir, state)`, and `readRunState(dir)` with strict schema/OID/permission validation | `npm test` + `npm run typecheck` |
| Runner state persistence & multi-phase resume | `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts` | Write `state.json` on every transition in `supervise()`; validate `state.json` as a pointer over `run.json`, `startup.json`/`resumedFrom`, and `<stage>-N/accepted.json` in `readCheckpoint()` (fallback to legacy scan only when absent); support resuming at `execute`, `simplify`, or `verify` with accurate writer/`simplifiedBy` provenance and `acceptedStage` finally tracking | `npm run test:all` |
| Documentation | `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md` | Document `state.json`, `_state.ts` in Module reference, and multi-phase `/stage-runner-resume` (`execute`, `simplify`, `verify`) | `npm test` + explicit `chezmoi diff` |

### Key Decisions
- **User-approved scope (source of truth):** In this session the user explicitly approved implementing the 3-PR sequence autonomously: (1) model selection CLI flags (merged in `#247`), (2) atomic `state.json` manifest + multi-phase resume (`execute`, `simplify`, `verify`), and (3) structured event supervision.
- **`state.json` is a validated pointer, not an independent authority:** `readCheckpoint()` always validates `run.json`, `startup.json`/`resumedFrom`, live Git invariants, and the pointed `<stage>-N/accepted.json` (which must agree with `state.json`'s `currentHead`, `writers`, and `simplifiedBy` when `nextStage === "verify"`). Legacy bundles without `state.json` fall back to directory scanning (`nextStage: "execute"`).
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

| Event | `status` | `phase` | `nextStage` | Fields updated |
|---|---|---|---|---|
| `run-start` (after `run.json`) | `"running"` | `"init"` | `resume?.nextStage ?? "execute"` | Initial metadata, `writers`, `simplifiedBy`, `acceptedAttempt: null` |
| `startup-rebase` | `"running"` | `"startup"` | `"execute"` | `base = rebased`, `currentHead = rebased` |
| `phase-change` | `"running"` | `<phase>` | unchanged | `phase`, `updatedAt` |
| `execute-accepted` (tasks remain) | `"running"` | `"execute"` | `"execute"` | `currentHead = head`, `writers`, `acceptedAttempt = "execute-N"` |
| `execute-accepted` (all tasks done) | `"running"` | `"execute"` | `"simplify"` | `currentHead = head`, `writers`, `acceptedAttempt = "execute-N"` |
| `simplify-accepted` | `"running"` | `"simplify"` | `"verify"` | `currentHead = head`, `writers`, `simplifiedBy = id(o.models.simplify)`, `acceptedAttempt = "simplify-N"` |
| `verify-recovery` (writer added) | `"running"` | `"recovery"` | `"verify"` | `writers`, `currentHead = head` (persists recovery writers immediately) |
| `verify-accepted` / `publish-start` | `"running"` | `"publish"` | `null` | `currentHead = prev`, `nextStage = null` (disables resume once publish starts) |
| `published` | `"running"` | `"publish"` | `null` | `published = { url, number, head }`, `reviewedHeads` |
| `complete` | `"completed"` | unchanged | `null` | `status = "completed"`, `nextStage = null`, `outcome` |
| `failure` (non-uncertain) | `"stopped"` | unchanged | unchanged (keeps last resumable stage or `null`) | `status = "stopped"`, `outcome` |
| `uncertain-stop` (`markUncertain`) | `"uncertain"` | unchanged | `null` | `status = "uncertain"`, `nextStage = null`, `outcome` |

- **Writer and simplifier provenance on resume:**
  - In `supervise()`, add `id(o.models.execute)` to `writers` only when starting at `nextStage === "execute"`; when resuming at `simplify` or `verify`, preserve only `resume.checkpoint.writers` (plus any new recovery writers if recovery runs).
  - In `supervise()`, when resuming at `verify`, check verifier independence against `resume.checkpoint.simplifiedBy` (not the unused `o.models.simplify`), and pass `--simplified-by` using `resume.checkpoint.simplifiedBy`.
  - In `index.ts`, `chooseStageModels()` continues collecting/accepting all three model specs (keeping the CLI interface uniform), while `handleResumeCommand` passes `[...checkpoint.writers, ...(checkpoint.simplifiedBy ? [checkpoint.simplifiedBy] : [])]` as `savedWriters`, and `chooseStageModels()` excludes `execute`/`simplify` from verifier only when those stages will actually run (when `resumeStage` is `"simplify"`, only `simplify` is added to `excluded`; when `resumeStage` is `"verify"`, neither unused `execute` nor unused `simplify` is added to `excluded`, only `savedWriters`).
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
- **Resuming a completed, uncertain, or publish-started/published run:** `readCheckpoint()` refuses with an explicit error (`nextStage === null` or `status === "completed"` or `status === "uncertain"` or `published !== undefined`).
- **Resuming at `simplify` or `verify` when plan checkboxes remain unchecked:** `readCheckpoint()` rejects because all execution tasks must be complete before `simplify` or `verify`.
- **Resuming at `simplify`, accepting `simplify`, and then failing in `verify`:** `supervise()`'s `finally` block tracks `acceptedStage` (true when any `execute` or `simplify` stage was accepted in this run) so it emits `resume-checkpoint` for the new run's `verify` checkpoint instead of checking the superseded source run.
- **Resuming at `verify` when `--simplify` equals `--verify` (unused) vs when `simplifiedBy` equals `--verify` (dependent):** Unused `--simplify` is allowed; matching `simplifiedBy` is rejected.

### Rollout and Rollback
- **Owner:** `@maruina`
- **Rollout:** Run `npm run test:all`, verify explicit `chezmoi diff`, apply reviewed targets, restart Pi, run `/stage-runner-doctor`.
- **Rollback:** Revert the PR commit on `main`, reapply explicit targets, and restart Pi. `_state.ts` is `_`-prefixed so an orphaned copy in `~/.pi/agent/extensions/stage-runner/` is inert if left behind.

### Test Strategy
- **Unit seam (`npm test`):** `_runner.test.ts` tests `writeRunState()`/`readRunState()` (round-trip, `0o600` mode, absent returns `undefined`, corrupt/invalid schema/bad OID/invalid `nextStage`/non-private mode throws) and static cycle-free import graph. `_index.test.ts` verifies `chooseStageModels()` / `handleResumeCommand` excludes `simplifiedBy` from verifier choices and does not exclude unused `execute`/`simplify` picks when resuming at `verify`.
- **Integration seam (`npm run test:integration`):** `_integration.test.ts` verifies: (1) final `state.json` written by a full run (`status: "completed"`, `published`, `writers`, `simplifiedBy`), (2) resuming from `state.json` at `simplify`, (3) resuming at `simplify` → failing in `verify` emits `resume-checkpoint` for the new run's `verify` checkpoint, (4) resuming at `verify` (preserving `--simplified-by` and allowing unused `--simplify === --verify` while rejecting `simplifiedBy === --verify`), (5) refusing resume after `verify` accepted / publish failure (`nextStage: null`), and (6) legacy `run.json`-only fixtures (removing `state.json`) still testing the legacy directory-scan path.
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

#### Scenario: Resume at `simplify`, fail in `verify`, then resume at `verify`
- GIVEN a stopped run whose `state.json` has `nextStage: "simplify"`, `status: "stopped"`, and a clean worktree at `currentHead` with all plan checkboxes checked
- WHEN `runResume()` runs, accepts `simplify`, and fails in `verify`
- THEN `supervise()` emits `resume-checkpoint` pointing to the new run's `verify` checkpoint (with `simplifiedBy` recorded), and a subsequent `runResume()` starts directly at `verify`, passes `--simplified-by` using `simplifiedBy`, excludes `simplifiedBy` from verifier selection (without adding unused `execute`/`simplify` choices), and publishes the verified commit

#### Scenario: Negative — resume refuses publish-started, completed, uncertain, or unchecked-plan runs
- GIVEN a `state.json` with `nextStage: null` (publish failure after `verify` accepted, or `published` set, or `status: "completed"` / `"uncertain"`), or `nextStage: "simplify"` with an unchecked `- [ ]` task remaining in `plan.md`
- WHEN `inspectResume()` validates the checkpoint
- THEN it throws a clear refusal error without modifying the worktree

## Execution Plan
### Slice 1: Atomic `_state.ts` leaf module and state persistence in `supervise()`
### Task 1: Add `_state.ts` and write `state.json` on every transition in `supervise()`
**Delivers:** Leaf module `_state.ts` (`RunState`, `ResumableStage`, `StateStatus`, `writeRunState`, `readRunState`) with unit tests, wired into `supervise()` per the State Transition Table, and verified by an integration assertion on the final `state.json`.
**Blocked by:** None
**Traces to:** Requirement: Atomic `state.json` run manifest
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [ ] Install dependencies in `dot_pi/agent/` with `npm ci --ignore-scripts` if `dot_pi/agent/node_modules` is absent.
- [ ] Add failing unit tests in `_runner.test.ts` covering `writeRunState()`/`readRunState()` (atomic `0o600` write, round-trip read, absent file returns `undefined`, invalid `schemaVersion`/bad OID/invalid `nextStage`/invalid `status`/non-private mode throws) and a failing integration assertion in `_integration.test.ts` checking the final `state.json` of a completed full run (`status: "completed"`, `nextStage: null`, `writers`, `simplifiedBy`, `published`).
- [ ] Create `dot_pi/agent/exact_extensions/stage-runner/_state.ts` importing only from `_lock.ts` and `../_shared/fs.ts` (zero cycles) implementing `RunState`, `ResumableStage`, `StateStatus`, `writeRunState()`, and `readRunState()`.
- [ ] Wire `supervise()` in `_runner.ts` to persist `state.json` on every row of the State Transition Table (`run-start`, `startup-rebase`, `phase-change`, `execute-accepted`, `simplify-accepted`, `verify-recovery`, `verify-accepted`/`publish-start`, `published`, `complete`, `failure`, `uncertain-stop`), and record `simplifiedBy` in `simplify-N/accepted.json`.
- [ ] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all tests, cycle check, and typecheck to pass.
- [ ] Commit with `feat(stage-runner): persist atomic state.json run manifest`.

### Slice 2: Multi-phase `/stage-runner-resume`, docs, and final verification
### Task 2: Enable multi-phase resume (`execute`, `simplify`, `verify`) from `state.json` with pointer validation and legacy fallback
**Delivers:** `readCheckpoint()`, `supervise()`, and `index.ts` resume cleanly from `state.json` (validated against `run.json`, `startup.json`/`resumedFrom`, and `<stage>-N/accepted.json`) at `execute`, `simplify`, or `verify` with accurate writer/`simplifiedBy` provenance, `acceptedStage` finally tracking, and legacy fallback.
**Blocked by:** Task 1
**Traces to:** Requirement: Multi-phase `/stage-runner-resume` from `state.json`
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`

- [ ] Add failing integration/unit tests in `_integration.test.ts` and `_index.test.ts` covering: resuming from `state.json` at `simplify` then failing in `verify` (verifying `resume-checkpoint` points to the new run's `verify` checkpoint), resuming at `verify` (verifying `--simplified-by` uses `simplifiedBy`, allowing unused `--simplify === --verify`, rejecting `simplifiedBy === --verify`, and not adding unused `execute` to `writers`), refusing resume after `verify` accepted / publish failure (`nextStage: null`) or with unchecked tasks at `simplify`, and removing `state.json` in legacy-fallback fixtures so existing `run.json`/`accepted.json` mutation tests continue exercising legacy directory scanning.
- [ ] Update `readCheckpoint()` in `_runner.ts` so when `state.json` exists it validates `run.json`, `startup.json`/`resumedFrom`, `state.json` (`nextStage !== null`, `status !== "completed"` unless `lock?.active`, `status !== "uncertain"`, `published === undefined`), the pointed `<stage>-N/accepted.json` (matching `head`, `writers`, and `simplifiedBy`), and live Git invariants (`sliceBoundary` for `execute`, zero unchecked tasks for `simplify`/`verify`); fall back to legacy directory scanning only when `state.json` is absent.
- [ ] Update `supervise()` in `_runner.ts` to: start at `resume?.checkpoint.nextStage ?? "execute"`, add `id(o.models.execute)` to `writers` only when `nextStage === "execute"`, validate verifier independence against `simplifiedBy` (not unused `o.models.simplify`) and pass `--simplified-by` using `resume.checkpoint.simplifiedBy` when resuming at `verify`, emit `resume-checkpoint` after accepting `execute` (both next slice and transition to `simplify`) and after accepting `simplify`, and replace `acceptedExecute` with `acceptedStage` in `finally`.
- [ ] Update `handleResumeCommand`, `chooseStageModels()`, and the `stage-runner-resume` command description in `index.ts` so `savedWriters` includes `checkpoint.simplifiedBy`, unused `execute`/`simplify` choices are not added to verifier exclusions when resuming at `simplify`/`verify`, and the description reads `"Resume an accepted checkpoint: /stage-runner-resume <run-id> ..."`.
- [ ] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all tests and typecheck to pass.
- [ ] Commit with `feat(stage-runner): support multi-phase resume from state.json`.

### Task 3: Update `README.md` and `AGENTS.md` and run final verification
**Delivers:** Accurate documentation of `state.json`, `_state.ts` module reference, and multi-phase `/stage-runner-resume`, plus full `npm run test:all` and explicit `chezmoi diff` verification.
**Blocked by:** Tasks 1-2
**Traces to:** All acceptance criteria
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, `dot_pi/agent/exact_extensions/stage-runner/_state.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [ ] Update `dot_pi/agent/exact_extensions/stage-runner/README.md` (`Resume an interrupted run`, replacing the outdated `"If a later phase started…"` wording, `Investigate a retained lock`, and adding `_state.ts` to `Module reference`) and `dot_pi/agent/AGENTS.md` (`Lifecycle`) to document `state.json` and resuming at `execute`, `simplify`, or `verify`. A failing unit test is not practical for prose documentation; validation uses `lifecycle-prompts.test.mjs` and explicit `chezmoi diff`.
- [ ] Run `cd dot_pi/agent && npm run test:all`; expect all unit, integration, typecheck, and smoke checks to pass.
- [ ] Run `chezmoi --source "$(git rev-parse --show-toplevel)" diff ~/.pi/agent/extensions/stage-runner/_state.ts ~/.pi/agent/extensions/stage-runner/_runner.ts ~/.pi/agent/extensions/stage-runner/index.ts ~/.pi/agent/extensions/stage-runner/_runner.test.ts ~/.pi/agent/extensions/stage-runner/_index.test.ts ~/.pi/agent/extensions/stage-runner/_integration.test.ts ~/.pi/agent/extensions/stage-runner/README.md ~/.pi/agent/AGENTS.md` and verify every changed target matches the source edits.
- [ ] Confirm `git diff --check origin/main...HEAD` exits 0 with no whitespace or conflict markers.
- [ ] Commit docs/verification ledger updates with `docs(stage-runner): document state.json and multi-phase resume`.

Note: Keep temporary `dot_pi/agent/node_modules` installed until independent `/verify` completes, then remove it before final closeout.

## Post-publication validation
- **Live `state.json` inspection on next `/stage-runner` run:** After independent `/verify`, apply targets with `chezmoi --source "$PWD" apply`, restart Pi in Rex, and run `/stage-runner` on the next plan (structured event supervision). Owner: `@maruina`. Trigger: after `/verify` passes and targets are applied. Expected evidence: `~/.pi/agent/lifecycle-runs/<run-id>/state.json` exists with mode `0600` and tracks `phase`, `currentHead`, `writers`, `simplifiedBy`, and `published`. Gates: building structured event supervision on top of `state.json`.
