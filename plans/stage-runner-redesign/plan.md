# Stage Runner Modular Redesign Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate circular imports, handoff/plan contract contradictions, duplicated ARP/plan/doctor logic, and operational hazards in `stage-runner` so autonomous execution from `plan.md` is deterministic and safe.
**Smallest user-feedback slice:** Slice 1 tightens `submit_stage_handoff` to per-stage TypeBox schemas, aligns `arp-fix`/`pr-draft` validation, blocks post-publication checkboxes and `Slice 0` in `preflight()`/`lifecycle-git.mjs`, passes the active slice to `/execute`, and fixes prompt and `AGENTS.md` contradictions.
**Out of Scope:** Replacing `run.json`/`accepted.json`/directory scanning with an atomic `state.json` manifest or adding mid-`simplify`/mid-`verify` resume (deferred until module boundaries are clean; revisit if multi-phase resume becomes a priority). Splitting the 1,416-line `_integration.test.ts` into separate files beyond targeted additions for changed behavior (deferred to a dedicated test-cleanup pass). Changing `paneArgv()` interactive Rex extension loading.
**Architecture:** Extract three zero-upward-import leaf modules (`_lock.ts`, `_plan.ts`, `_child.ts`) out of `_runner.ts`, then decompose `supervise()` (separating `runDesign()`) and `index.ts` into focused per-stage and per-command handlers while unifying the ARP review/fix loop in `_arp.ts`. Preserve the existing `~/.pi/agent/lifecycle-runs/` bundle format so `/stage-runner-resume` and existing integration contracts remain backward-compatible.
**Tech Stack:** TypeScript (Node.js ESM), TypeBox (`@sinclair/typebox` / `typebox`), Node `node:test`, Pi Coding Agent extension API, Git CLI, GitHub CLI (`gh`), Rex CLI, chezmoi.

---

## Skills loaded and used
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Required before planning decisions | Selected matching skills and structured this provenance table |
| `resolve-worktree` | `prompt-required` | Required to discover existing `design.md` across worktrees | Ran `lifecycle-git.mjs resolve --glob '**/plans/*/design.md'`; confirmed no upstream redesign design exists |
| `learning-lookup` | `prompt-required` | Required advisory lookup in `/plan` | Queried `Datadog/Learnings.md`; recorded 1 matched chezmoi template-rendering learning (no `.tmpl` files modified here) |
| `chezmoi` | `skill-loader` | Affected files live under `dot_pi/agent/` in the chezmoi source tree | Applied chezmoi source layout, `_`-prefixed helper module naming, and `npm test` / `chezmoi diff` validation rules |
| `codebase-research` | `prompt-required` | Carried from prior systematic review of `stage-runner` | Mapped all consumers (`rg`), verified zero external callers outside `stage-runner/`, and checked existing unit/integration test contracts |
| `feature-worktree` | `prompt-required` | Required before writing `plan.md` on a clean feature worktree | Created `maruina/stage-runner-redesign` from `origin/main` via Worktrunk without moving the base checkout |
| `write` | `skill-loader` | Drafting durable Markdown plan artifact | Applied direct, concrete prose and exact symbol/file naming |

## Implementation Contract
### Components Affected
| Component | Files | Responsibility | Verification |
|---|---|---|---|
| Handoff tool & validator | `dot_pi/agent/exact_extensions/stage-runner/_handoff.ts`, `_draft.ts`, `_arp.ts` | Per-stage TypeBox schemas for `submit_stage_handoff`; unified `arp-fix` and `pr-draft` validation; unified `0o600` handoff check | `npm test` (`_handoff.test.ts`, `_runner.test.ts`) |
| Plan parser & preflight | `dot_pi/agent/exact_extensions/stage-runner/_plan.ts` (new), `dot_pi/agent/exact_scripts/lifecycle-git.mjs` | Single unfenced-line/slice/checkbox parser; reject `Slice 0` and checkboxes under `## Post-publication validation` | `npm test` (`_runner.test.ts`, `lifecycle-git.test.mjs`) |
| Run lock & evidence primitives | `dot_pi/agent/exact_extensions/stage-runner/_lock.ts` (new) | `acquireRun`, `lockPath`, `prune`, `privateFile`, `evidence`, `safe`, `decode`, `sanitizeControlChars` | `npm test` + `npm run typecheck` |
| Child process & handoff runner | `dot_pi/agent/exact_extensions/stage-runner/_child.ts` (new) | `attempt`, `paneArgv`, `workExtensions`, `stageChildExtensions`, `events`, `privatizeSessions`, `WallTimeout`, `handoff`, `validate`, `anchorFinding`, `acceptFixes` | `npm test` + `npm run test:integration` |
| Git helpers | `dot_pi/agent/exact_extensions/stage-runner/_git.ts` | Add `isDefaultBranch()` helper used across runner, design, arp-review, publish, and doctor | `npm test` + `npm run typecheck` |
| Plan & design orchestrators | `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `_design.ts`, `_arp-review.ts`, `_arp.ts`, `index.ts` | Separate `runDesign()` from `supervise()`; decompose stage loop; guard `release()`; split `index.ts` commands; unify ARP fix iteration in `_arp.ts` | `npm run test:all` |
| Startup rebase, doctor & publish | `dot_pi/agent/exact_extensions/stage-runner/_startup.ts`, `_doctor.ts`, `_publish.ts` | Graceful `SIGTERM` before `SIGKILL` on rebase abort; doctor default-branch, shared `lockPath`, `ddtool` ARP auth, and work-extension checks; sanitized non-secret stderr in `_publish.ts` | `npm run test:all` |
| Prompts & documentation | `dot_pi/agent/exact_prompts/{execute.md,simplify.md,systematic-review.md}`, `dot_pi/agent/AGENTS.md`, `dot_pi/agent/exact_extensions/stage-runner/README.md` | Align stage-runner ledger/handoff rules, `/stage-runner-resume` working-directory guidance, and module documentation | `npm test` (`lifecycle-prompts.test.mjs`) + `chezmoi --source "$PWD" diff` |

### Key Decisions
- **Preserve on-disk run bundle format (Option A):** Keep `run.json`, `startup.json`, `accepted.json`, `completed`, and `lock-<sha256>`. Rejected alternative: replacing these files with a single atomic `state.json` manifest (benefit: cleaner state model and future multi-phase resume; rejected because it breaks backward compatibility with existing run bundles and widens blast radius across `_integration.test.ts`).
- **Keep `_draft.ts` raw-JSON-in-text fallback routed through `validateHandoffPayload`:** Preserves existing `_runner.test.ts` fallback contracts while eliminating duplicated `title`/`body`/`blocked` byte-length and character checks.
- **Keep minimal/untitled slice compatibility in `preflight()`:** Existing tests (`_runner.test.ts:565` and `_integration.test.ts:557`) exercise plans with `### Slice 1` (no title) and checkboxes without `### Task 1:`. `preflight()` blocks only checkboxes under `## Post-publication validation` and `### Slice 0` headings so valid minimal plans continue working while preventing post-publication gates from running as execution tasks.
- **Keep `dot_pi/agent/exact_extensions/stage-runner/index.ts` as the sole extension entrypoint:** All new leaf modules use the `_` prefix so Pi's extension auto-discovery ignores them.

### Implementation Constraints
- Every changed line must live in the chezmoi source tree (`dot_pi/agent/...`), never in rendered `~/.pi/agent/...` targets.
- No circular imports among `dot_pi/agent/exact_extensions/stage-runner/*.ts`; leaf modules (`_git.ts`, `_handoff.ts`, `_lock.ts`, `_plan.ts`, `_child.ts`) must not import from `_runner.ts`, `_startup.ts`, `_draft.ts`, `_design.ts`, `_arp-review.ts`, `_doctor.ts`, or `index.ts`.
- Run `npm ci --ignore-scripts` in `dot_pi/agent/` before running `npm test`, `npm run typecheck`, `npm run test:integration`, and `npm run test:all`; remove `dot_pi/agent/node_modules` only after final verification completes (per repository `AGENTS.md`).
- **Stop conditions:** Stop and ask if any change requires altering `~/.pi/agent/lifecycle-runs/` on-disk schema, modifying `models.json.tmpl`, or relaxing a security/provenance check in `_recovery.ts`, `_publish.ts`, or `_arp.ts`.

### Security and Observability Requirements
- `_publish.ts` must never emit `GH_TOKEN`, `GITHUB_TOKEN`, or `gh auth token` stdout/stderr in error messages; redact any active token before including command diagnostics.
- `_doctor.ts` `ddtool` ARP auth check must validate exit status and non-empty token format without printing or storing the token value.
- All handoff files remain private `0o600` regular files (`nlink === 1`, `uid === getuid()`, size `<= 64 KiB`).
- Control-character sanitization (`sanitizeControlChars`) must neutralize ASCII control characters (`\x00-\x1f`, `\x7f-\x9f`) while preserving valid UTF-8 display text where appropriate (widget titles, status messages).

### Failure Modes to Handle
- **Agent submits invalid `arp-fix` handoff (e.g., `changeSummary > 1024` chars, duplicate finding ID, or non-40-char SHA):** `submit_stage_handoff` rejects immediately during the child turn so the agent can self-correct instead of exiting and failing post-exit.
- **Plan contains checkboxes under `## Post-publication validation` or `### Slice 0`:** `preflight()` fails before lock acquisition or confirmation; `lifecycle-git.mjs lint-plan` and `next-slice` reject `Slice 0`.
- **Startup `git rebase` canceled or timed out:** `_startup.ts` sends `SIGTERM` to `-child.pid`, waits up to 3 seconds for clean exit (allowing Git to remove `.git/index.lock`), and sends `SIGKILL` only if still alive before running `git rebase --abort`.
- **`release()` throws during error unwind in `supervise()`:** Caught and attached/logged without masking the primary run error and evidence directory path.
- **Missing work-profile extension (`dd-ai-gateway` or `pi-client-session-id`):** `stageChildExtensions()` gates `workExtensions()` on `getProfile(env, profilePath) === "work"` and passes them unconditionally (instead of silently dropping them via `fs.existsSync`), while `_doctor.ts` verifies their presence on disk in the work profile.

### Rollout and Rollback
- **Owner:** `@maruina`
- **Rollout:** Follow `stage-runner/README.md` (`Install or roll back verified publication`): stop active runs, run `npm run test:all` in `dot_pi/agent/`, preview explicit changed targets with `chezmoi --source "$PWD" diff`, apply only reviewed targets, restart Pi, and run `/stage-runner-doctor`.
- **Rollback:** Stop active runs, confirm child exit, revert the PR commit on `main`, reapply the explicit target files (including removing `_lock.ts`, `_plan.ts`, `_child.ts` via `chezmoi apply`), and restart Pi. Existing run bundles remain readable.

### Test Strategy
- **Unit & contract seam (`npm test` in `dot_pi/agent/`):** `_handoff.test.ts`, `_runner.test.ts`, `_index.test.ts`, `_doctor.test.ts`, `lifecycle-git.test.mjs`, `lifecycle-prompts.test.mjs`. Cover per-stage schemas, `arp-fix`/`pr-draft` parity, `preflight()` post-publication checkboxes and `Slice 0`, static import-cycle check, `runDoctor` default-branch/lock/`ddtool`/work-extension checks, and `_publish.ts` token redaction.
- **Typecheck (`npm run typecheck`):** `tsc -p tsconfig.json` in `dot_pi/agent/`.
- **Integration seam (`npm run test:integration`):** `_integration.test.ts` (real Git + fixture Pi/Rex/gh/ssh) and `worktrunk/activity.test.ts`. Cover graceful `SIGTERM` rebase abort, multi-finding `needs-operator` reporting in shared ARP loop, and unchanged end-to-end execute/resume/design/ARP contracts.
- **Full gate (`npm run test:all`):** Runs unit, integration, typecheck, and smoke checks.

### Validation Limits
- Fixture-based tests prove Git, Rex protocol, GitHub CLI, and ARP HTTP contracts deterministically, but do not prove live GitHub SSH/API authentication, live `ddtool` token issuance, or live ARP server behavior (accepted limit matching `stage-runner/README.md`; covered under `## Post-publication validation`).
- `_rex-wait.test.mjs` requires `PI_STAGE_RUNNER_REX_SMOKE=1` against a real Rex server and is skipped in routine `npm run test:all` (accepted existing limit).

### Advisory Learning Lookup
- Queried Obsidian `Datadog/Learnings.md` via `learn-evidence.mjs learning-sections` (`stage-runner`, `handoff`, `lifecycle`, `arp`, `chezmoi`).
- Matched 1 section: `Render piped chezmoi templates against an initialized config, not --init` (`2026-07-15`). Not triggered here because this plan modifies no `.tmpl` files.

## Acceptance Criteria
### Requirement: Stage-scoped handoff schema and validation parity
The system SHALL register a stage-specific parameter schema in `submit_stage_handoff` and validate `arp-fix` and `pr-draft` payloads with identical rules in `_handoff.ts`, `_arp.ts`, and `_draft.ts`.

#### Scenario: Stage-scoped tool schema hides unrelated stage fields
- GIVEN a child Pi session with `PI_STAGE_RUNNER_STAGE=execute` and `PI_STAGE_RUNNER_HANDOFF` set
- WHEN `stageRunnerHandoff()` registers `submit_stage_handoff`
- THEN the registered parameter schema contains only `summary`, `status`, and `blocker`, and omits `title`, `body`, `blocked`, `reviewedBlob`, `designPath`, `planPath`, and `findings`

#### Scenario: `arp-fix` validation rejects oversized `changeSummary` and duplicate IDs inside `submit_stage_handoff`
- GIVEN a child Pi session with `PI_STAGE_RUNNER_STAGE=arp-fix`
- WHEN `submit_stage_handoff` is called with a `changeSummary` longer than 1,024 characters or duplicate finding IDs or a 64-character SHA
- THEN `submit_stage_handoff` throws a validation error before writing `handoff.json`, matching `partitionFindingFixes()`

#### Scenario: Negative — valid `execute` and `arp-fix` payloads still succeed
- GIVEN a valid `execute` (`{ summary, status: "success" }`) or `arp-fix` (`{ summary, findings: [{ id: 1, disposition: "fixed", fixSha: "<40-hex>", changeSummary: "ok" }] }`) payload
- WHEN `submit_stage_handoff` executes
- THEN it atomically writes a `0o600` JSON file that `handoff()` accepts

### Requirement: Unified `0o600` handoff enforcement
The system SHALL require mode `0o600` for every handoff stage in `handoff()`.

#### Scenario: Non-`0600` handoff file rejected for `execute`
- GIVEN an `execute` handoff file with mode `0o644` or `0o700`
- WHEN `handoff(file, "execute")` reads it
- THEN it throws an error rejecting the permissions

#### Scenario: Negative — `0o600` handoff file accepted
- GIVEN an `execute` handoff file with mode `0o600` written by `submit_stage_handoff`
- WHEN `handoff(file, "execute")` reads it
- THEN it returns the validated payload

### Requirement: Structural plan preflight and slice-number parity
The system SHALL reject checkboxes under `## Post-publication validation` and `### Slice 0` in `preflight()` and `lifecycle-git.mjs`, while preserving compatibility with minimal untitled slices.

#### Scenario: Post-publication checkbox blocks `preflight()`
- GIVEN a `plan.md` containing `- [ ] Check prod metrics` under `## Post-publication validation`
- WHEN `preflight()` validates the plan
- THEN `preflight()` throws before lock acquisition or confirmation

#### Scenario: `Slice 0` rejected consistently in `preflight()` and `lifecycle-git.mjs`
- GIVEN a `plan.md` containing `### Slice 0: Setup`
- WHEN `preflight()`, `lifecycle-git.mjs lint-plan`, or `lifecycle-git.mjs next-slice` parses the plan
- THEN `preflight()` throws, `lint-plan` reports `ok: false`, and `next-slice` does not select Slice 0

#### Scenario: Negative — minimal untitled slice plan still passes `preflight()`
- GIVEN a valid unstarted plan with `### Slice 1` and `- [ ] real task` (and fenced example checkboxes)
- WHEN `preflight()` validates the plan
- THEN `preflight()` succeeds without error

### Requirement: Cycle-free modular architecture
The system SHALL organize `stage-runner/*.ts` with zero circular runtime imports, separate `runDesign()` from `supervise()`, separate `index.ts` command handlers, and share one ARP fix iteration helper between `/stage-runner` and `/arp-review`.

#### Scenario: Static import graph has no cycles
- GIVEN all `.ts` files under `dot_pi/agent/exact_extensions/stage-runner/`
- WHEN the import-graph test resolves relative imports across those files
- THEN zero strongly connected cycles exist

#### Scenario: Shared ARP loop reports all `needs-operator` reasons in both `/stage-runner` and `/arp-review`
- GIVEN an `arp-fix` handoff marking two findings as `needs-operator`
- WHEN either `/stage-runner` or `/arp-review` processes the handoff
- THEN the runner stops before pushing and includes both finding IDs and reasons in the error message

#### Scenario: Negative — existing `/stage-runner`, `/stage-runner-resume`, `/stage-runner-design`, and `/arp-review` flows remain green
- GIVEN the existing `_integration.test.ts` and `_index.test.ts` suites
- WHEN `npm run test:all` runs
- THEN every existing scenario passes without changing the on-disk run bundle format

### Requirement: Operational hardening for rebase abort, doctor checks, work extensions, and publish diagnostics
The system SHALL terminate `git rebase` with `SIGTERM` before `SIGKILL`, align `/stage-runner-doctor` with runner invariants, fail fast on missing work-profile extensions, and include redacted non-secret diagnostics in `_publish.ts` failures.

#### Scenario: Startup rebase tries `SIGTERM` before `SIGKILL`
- GIVEN an in-flight `git rebase` in `_startup.ts` that receives an abort signal
- WHEN the abort handler runs
- THEN it sends `SIGTERM` to `-child.pid` first and escalates to `SIGKILL` only if the child has not exited within the grace window

#### Scenario: `/stage-runner-doctor` detects non-`main` default branches and ARP token failures
- GIVEN a repository whose `origin/HEAD` is `origin/trunk` (checked out on `trunk`), or a work-profile `ddoghq/*` branch where `ddtool auth token` fails
- WHEN `runDoctor()` runs
- THEN `Worktree` warns that `trunk` is the default branch, and `ARP auth` fails when `ddtool` fails without printing any token

#### Scenario: Negative — `_publish.ts` never leaks `GH_TOKEN` in error messages
- GIVEN a failing `gh` command in `_publish.ts` whose stderr echoes the token value
- WHEN `publisher().inspect()` or `publish()` throws
- THEN the error includes sanitized non-secret stderr context and redacts the token completely

## Execution Plan
### Slice 1: Handoff & plan-contract hardening
### Task 1: Scope `submit_stage_handoff` schemas per stage and align `arp-fix`/`pr-draft` validation
**Delivers:** Stage-specific TypeBox parameter schemas in `_handoff.ts`, aligned `arp-fix` validation (40-char SHA, `changeSummary <= 1024`, unique IDs), unified `0o600` handoff mode check, and deduplicated `_draft.ts` validation.
**Blocked by:** None
**Traces to:** Requirement: Stage-scoped handoff schema and validation parity; Requirement: Unified `0o600` handoff enforcement
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_handoff.ts`, `dot_pi/agent/exact_extensions/stage-runner/_handoff.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_arp.ts`, `dot_pi/agent/exact_extensions/stage-runner/_draft.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [ ] Install dependencies in `dot_pi/agent/` with `npm ci --ignore-scripts` if `dot_pi/agent/node_modules` is absent.
- [ ] Add failing unit tests in `_handoff.test.ts` and `_runner.test.ts` covering: per-stage registered parameter keys (e.g. `execute` excludes `title`/`reviewedBlob`), `arp-fix` rejection of `changeSummary.length > 1024`, duplicate finding IDs, and 64-char SHAs in `submit_stage_handoff`, and `handoff()` rejecting non-`0o600` mode (e.g. `0o644` and `0o700`) for `execute`.
- [ ] Update `_handoff.ts` to select a stage-specific TypeBox schema keyed by `typedStage` and tighten `validateHandoffPayload("arp-fix")` to match `partitionFindingFixes()` (`40-hex` SHA, `changeSummary.trim().length <= 1024`, unique positive integer IDs).
- [ ] Update `_draft.ts` `accept()` fallback to validate parsed JSON via `validateHandoffPayload()` (preserving exact allowed-key checks and existing blocked/oversized error messages).
- [ ] Update `handoff()` in `_runner.ts` to require `(st.mode & 0o777) === 0o600` for all stages.
- [ ] Run `cd dot_pi/agent && npm test && npm run typecheck`; expect all unit tests and typecheck to pass.
- [ ] Commit with `fix(stage-runner): scope handoff schemas per stage and align validation`.

### Task 2: Align plan preflight, slice parsing, and prompt/documentation contracts
**Delivers:** `preflight()` and `lifecycle-git.mjs` reject `Slice 0` and checkboxes under `## Post-publication validation`; `/execute` receives the active slice number from `_runner.ts`; `execute.md`, `simplify.md`, `systematic-review.md`, `_arp.ts`, `_design.ts`, and `AGENTS.md` are consistent with runner behavior.
**Blocked by:** Task 1
**Traces to:** Requirement: Structural plan preflight and slice-number parity
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`, `dot_pi/agent/exact_scripts/lifecycle-git.mjs`, `dot_pi/agent/exact_scripts/lifecycle-git.test.mjs`, `dot_pi/agent/exact_prompts/execute.md`, `dot_pi/agent/exact_prompts/simplify.md`, `dot_pi/agent/exact_prompts/systematic-review.md`, `dot_pi/agent/exact_extensions/stage-runner/_arp.ts`, `dot_pi/agent/exact_extensions/stage-runner/_design.ts`, `dot_pi/agent/AGENTS.md`

- [ ] Add failing unit tests in `_runner.test.ts` and `lifecycle-git.test.mjs` verifying that checkboxes under `## Post-publication validation` fail `preflight()`, `### Slice 0: Setup` fails `preflight()` and `lint-plan` and is ignored by `next-slice`, and existing minimal untitled slice plans still pass `preflight()`.
- [ ] Update `preflight()` in `_runner.ts` to reject unfenced checkboxes under `## Post-publication validation` and `### Slice 0` headings; pass the active slice number and title (when present) into the `/execute` prompt; emit a warning message event if `readCheckpoint()` fails after an accepted slice instead of swallowing the reason silently.
- [ ] Update `lintPlan()` and `nextSlice()` in `lifecycle-git.mjs` to require `number > 0` for `### Slice N:`.
- [ ] Update `execute.md` `## Stage runner` to state that committed slices must not retain `**In progress**` markers and that `**Execution writer**` belongs only in the completed slice; remove manual-file JSON-write fallback wording from `execute.md`, `simplify.md`, `systematic-review.md`, `_arp.ts`, and `_design.ts` where `submit_stage_handoff` is always registered; update `dot_pi/agent/AGENTS.md` so `/stage-runner-resume` matches `stage-runner/README.md` (runnable from `main` checkout).
- [ ] Run `cd dot_pi/agent && npm test && npm run typecheck`; expect all unit, prompt, and script tests to pass.
- [ ] Commit with `fix(stage-runner): harden plan preflight and align lifecycle prompt contracts`.

### Slice 2: Leaf-module extraction & cycle-free imports
### Task 3: Extract `_lock.ts`, `_plan.ts`, and `_child.ts` leaf modules and remove all circular imports
**Delivers:** Cycle-free dependency graph across `stage-runner/*.ts`, shared `sanitizeControlChars()` and `isDefaultBranch()` helpers, and a static import-cycle guard test.
**Blocked by:** Task 2
**Traces to:** Requirement: Cycle-free modular architecture
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_lock.ts`, `dot_pi/agent/exact_extensions/stage-runner/_plan.ts`, `dot_pi/agent/exact_extensions/stage-runner/_child.ts`, `dot_pi/agent/exact_extensions/stage-runner/_git.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_startup.ts`, `dot_pi/agent/exact_extensions/stage-runner/_draft.ts`, `dot_pi/agent/exact_extensions/stage-runner/_design.ts`, `dot_pi/agent/exact_extensions/stage-runner/_arp-review.ts`, `dot_pi/agent/exact_extensions/stage-runner/_doctor.ts`, `dot_pi/agent/exact_extensions/stage-runner/_arp.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [ ] Add a failing unit test in `_runner.test.ts` that parses relative `./` imports across all non-test `dot_pi/agent/exact_extensions/stage-runner/*.ts` files and asserts zero cycles (confirm it fails on the current circular imports).
- [ ] Create `_lock.ts` (`acquireRun`, `lockPath`, `prune`, `privateFile`, `evidence`, `evidenceStat`, `privateDirectory`, `safe`, `decode`, `sanitizeControlChars`, `objectId`, `runIdPattern`), `_plan.ts` (`unfencedLines`, `unchecked`, `completedTasks`, `activeSlice`, `sliceTaskProgress`, `sliceBoundary`, `preflight`), and `_child.ts` (`attempt`, `paneArgv`, `workExtensions`, `stageChildExtensions`, `events`, `privatizeSessions`, `WallTimeout`, `handoff`, `validate`, `anchorFinding`, `acceptFixes`, `id`, shared `Choice`/`Phase`/`RunnerEvent`/`Options` types). Add `isDefaultBranch(branch, defaultBranch)` to `_git.ts`.
- [ ] Update `_startup.ts`, `_draft.ts`, `_design.ts`, `_arp-review.ts`, `_doctor.ts`, `_arp.ts`, `index.ts`, and `_runner.ts` to import from the new leaf modules (and `isDefaultBranch` / `sanitizeControlChars`), eliminating all upward imports to `_runner.ts`. Re-export public test-facing helpers from `_runner.ts` so existing tests stay compatible without churn.
- [ ] Run `cd dot_pi/agent && npm test && npm run typecheck`; expect the new cycle-detection test, all unit tests, and typecheck to pass.
- [ ] Commit with `refactor(stage-runner): extract leaf modules and eliminate circular imports`.

### Slice 3: Decompose `supervise()`, `index.ts`, and unify the ARP loop
### Task 4: Separate `runDesign()` from `supervise()`, decompose stage helpers, and split `index.ts` command handlers
**Delivers:** Dedicated `runDesign()` entrypoint without `"brief" in o` union guards, decomposed stage functions and error-safe `release()` in `_runner.ts`, and separate per-command handlers in `index.ts`.
**Blocked by:** Task 3
**Traces to:** Requirement: Cycle-free modular architecture
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [ ] Add a unit test in `_runner.test.ts` verifying that a failure inside `release()` does not mask the primary error thrown during a run.
- [ ] Separate `runDesign()` in `_runner.ts` so it validates the feature branch, calls `acquireRun()`, writes `run.json`, and calls `designStages()` directly; narrow `supervise()` to `Options` only.
- [ ] Extract the `while (true)` body in `supervise()` into named helper functions (e.g. `runStageAttempt`, `runExecuteWithAutoResume`, `runRecoveryAndAccept`, `publishAndReview`) and guard `release()` in `finally` so it does not clobber an already-thrown error.
- [ ] Split `index.ts`'s multiplexed `command(kind)` factory into dedicated handlers (`handlePlanCommand`, `handleResumeCommand`, `handleDesignCommand`, `handleArpReviewCommand`) sharing `runExclusive()` and `selectModel()` helpers; replace `maxHeads !== undefined` branching with explicit per-command wiring.
- [ ] Run `cd dot_pi/agent && npm test && npm run typecheck`; expect all unit tests and typecheck to pass.
- [ ] Commit with `refactor(stage-runner): split supervise, runDesign, and index command handlers`.

### Task 5: Unify the ARP fix/review iteration helper across `_runner.ts` and `_arp-review.ts`
**Delivers:** One shared `runArpFixIteration()` helper in `_arp.ts` used by both `/stage-runner` and `/arp-review`, reporting every `needs-operator` finding ID and reason consistently.
**Blocked by:** Task 4
**Traces to:** Requirement: Cycle-free modular architecture
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_arp.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_arp-review.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [ ] Add a failing unit test in `_runner.test.ts` verifying that `runArpFixIteration()` (and `/stage-runner`'s ARP fix path) reports all `needs-operator` finding IDs and reasons rather than stopping at only the first entry.
- [ ] Extract `runArpFixIteration()` in `_arp.ts` handling anchoring, `findings.json` persistence, `attempt(..., "arp-fix", ...)`, `partitionFindingFixes()`, multi-finding `needs-operator` error formatting, and `acceptFixes()`.
- [ ] Wire both `_runner.ts` (with its `plan.md`-unchanged check) and `_arp-review.ts` through `runArpFixIteration()`.
- [ ] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all unit, integration, and typecheck checks to pass.
- [ ] Commit with `refactor(stage-runner): share ARP fix iteration helper across runner and arp-review`.

### Slice 4: Operational hardening, docs, and final verification
### Task 6: Harden `_startup.ts` rebase termination, `_doctor.ts`, `workExtensions()`, and `_publish.ts` errors
**Delivers:** Graceful `SIGTERM`→`SIGKILL` rebase abort in `_startup.ts`, accurate default-branch/lock/`ddtool`/work-extension checks in `_doctor.ts`, profile-gated fail-fast `workExtensions()`, and token-redacted stderr diagnostics in `_publish.ts`.
**Blocked by:** Task 5
**Traces to:** Requirement: Operational hardening for rebase abort, doctor checks, work extensions, and publish diagnostics
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_startup.ts`, `dot_pi/agent/exact_extensions/stage-runner/_doctor.ts`, `dot_pi/agent/exact_extensions/stage-runner/_doctor.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_child.ts`, `dot_pi/agent/exact_extensions/stage-runner/_publish.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [ ] Add failing unit tests covering: `_doctor.ts` warning on a non-`main`/`master` default branch (`trunk`), failing when `ddtool auth token` fails on an ARP-eligible repo (without printing token text), and failing when a required work-profile extension is missing on disk; `_child.ts` including `workExtensions` unconditionally for `work` profile and omitting them for `personal` profile; `_publish.ts` preserving sanitized stderr while redacting `GH_TOKEN` and suppressing `gh auth token` output.
- [ ] Update `_startup.ts` rebase abort handler to send `SIGTERM` to `-child.pid` first with a 3-second escalation timer to `SIGKILL`, clearing the timer on `close`.
- [ ] Update `_doctor.ts` to use `resolveOriginDefaultBranch()` (via `execCommand`) and `isDefaultBranch()`, import `lockPath()` from `_lock.ts`, check work-profile extension presence when `profile === "work"`, and run a read-only `ddtool auth token rapid-ai-devx --datacenter us1.ddbuild.io` check when `target.review` is `true`.
- [ ] Update `stageChildExtensions(env, stage, profilePath)` in `_child.ts` to gate `workExtensions()` on `getProfile(env, profilePath) === "work"` and include them unconditionally for all stages in the work profile (instead of silently filtering with `fs.existsSync`), while omitting them in the personal profile.
- [ ] Update `command()` in `_publish.ts` to include sanitized stderr (with any active token redacted, and omitting output for `gh auth token`) when `git` or `gh` fails.
- [ ] Run `cd dot_pi/agent && npm test && npm run typecheck`; expect all unit tests and typecheck to pass.
- [ ] Commit with `fix(stage-runner): harden rebase abort, doctor checks, work extensions, and publish errors`.

### Task 7: Update documentation and `AGENTS.md` for redesigned `stage-runner`
**Delivers:** Accurate `stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, and repository `AGENTS.md` reflecting updated doctor checks, handoff rules, and module boundaries.
**Blocked by:** Task 6
**Traces to:** Requirement: Operational hardening for rebase abort, doctor checks, work extensions, and publish diagnostics; Requirement: Stage-scoped handoff schema and validation parity
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, `AGENTS.md`

- [ ] Inspect `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, and root `AGENTS.md` for any stale descriptions of `/stage-runner-doctor`, handoff submission, `/stage-runner-resume`, or `stage-runner` architecture; update affected sections (or record in the ledger why root `AGENTS.md` needs no change).
- [ ] Run `cd dot_pi/agent && npm test` (including `lifecycle-prompts.test.mjs`) and `chezmoi --source "$PWD" diff ~/.pi/agent/extensions/stage-runner/README.md ~/.pi/agent/AGENTS.md`; expect clean prompt tests and only intended diff lines.
- [ ] Commit with `docs(stage-runner): align README and AGENTS guidance with redesigned runner`.

### Task 8: Final verification
**Delivers:** Full pre-publication verification evidence across unit, integration, typecheck, smoke, and chezmoi diff checks.
**Blocked by:** Tasks 1-7
**Traces to:** All acceptance criteria
**Files:** `dot_pi/agent/exact_extensions/stage-runner/`, `dot_pi/agent/exact_prompts/`, `dot_pi/agent/exact_scripts/`, `dot_pi/agent/AGENTS.md`

- [ ] Run `cd dot_pi/agent && npm run test:all`; expect unit, integration, typecheck, and smoke suites to pass with 0 failures.
- [ ] Run `chezmoi --source "$PWD" diff` against each explicit changed target file under `~/.pi/agent/extensions/stage-runner/` (including `_lock.ts`, `_plan.ts`, `_child.ts`, `_runner.ts`, `_handoff.ts`, `_startup.ts`, `_draft.ts`, `_design.ts`, `_arp.ts`, `_arp-review.ts`, `_doctor.ts`, `_git.ts`, `_publish.ts`, `index.ts`, `README.md`), `~/.pi/agent/prompts/{execute.md,simplify.md,systematic-review.md}`, `~/.pi/agent/scripts/lifecycle-git.mjs`, and `~/.pi/agent/AGENTS.md` (not directory targets, which can hide drift) and verify every changed target matches the source edits.
- [ ] Confirm `git diff --check origin/main..HEAD` exits 0 with no whitespace or conflict markers.
- [ ] Remove temporary `dot_pi/agent/node_modules` only after independent `/verify` completes (leave installed if `/verify` will run next).

## Post-publication validation
- **Live `/stage-runner-doctor` and startup confirmation check:** After independent `/verify`, apply only the reviewed target files with `chezmoi --source "$PWD" apply`, restart Pi in a local Rex pane on a feature branch, run `/stage-runner-doctor`, and confirm all checks pass (including `ARP auth` in work profile on a `ddoghq/*` repo). Owner: `@maruina`. Trigger: after `/verify` passes and before first live `/stage-runner` publication run. Expected evidence: `Stage runner doctor: ready` output. Gates: live `/stage-runner` use.
- **Live Rex wait smoke test (`_rex-wait.test.mjs`):** Run `PI_STAGE_RUNNER_REX_SMOKE=1 node --test dot_pi/agent/exact_extensions/stage-runner/_rex-wait.test.mjs` against an isolated Rex test server if any Rex wait path is touched. Owner: `@maruina`. Trigger: optional post-merge validation before relying on Rex recovery. Expected evidence: passing smoke test. Gates: live Rex recovery confidence.
