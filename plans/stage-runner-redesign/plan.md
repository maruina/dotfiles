# Stage Runner Modular Redesign Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eliminate circular imports, handoff/plan contract contradictions, duplicated ARP/plan/doctor logic, and operational hazards in `stage-runner` so autonomous execution from `plan.md` is deterministic and safe.
**Smallest user-feedback slice:** Slice 1 tightens `submit_stage_handoff` to per-stage flat TypeBox schemas, aligns `arp-fix`/`pr-draft` validation, blocks post-publication checkboxes and `Slice 0` in `preflight()`/`lifecycle-git.mjs`, passes the active slice to `/execute`, and fixes prompt and `AGENTS.md` contradictions.
**Out of Scope:** Replacing `run.json`/`accepted.json`/directory scanning with an atomic `state.json` manifest or adding mid-`simplify`/mid-`verify` resume (deferred until module boundaries are clean; revisit if multi-phase resume becomes a priority). Splitting the 1,416-line `_integration.test.ts` into separate files beyond targeted additions for changed behavior (deferred to a dedicated test-cleanup pass). Emitting command stderr in `_publish.ts` errors (deferred to avoid token-leak surface; revisit only if opaque `gh`/`git` publication failures block operations). Consolidating default-branch checks in `_arp-review.ts` (`_arp-review.ts:155,160` checks `main`/`master` before checking `resolveOriginDefaultBranch` at line 163; deferred to a follow-up). Changing `paneArgv()` interactive Rex extension loading.
**Architecture:** Extract three zero-upward-import leaf modules (`_lock.ts`, `_plan.ts`, `_child.ts`) out of `_runner.ts`, move ARP-domain helpers (`anchorFinding`, `acceptFixes`) into `_arp.ts`, then decompose `supervise()` (separating `runDesign()`) and `index.ts` into focused per-stage and per-command handlers while unifying the ARP review/fix loop in `_arp.ts`. Preserve the existing `~/.pi/agent/lifecycle-runs/` bundle format so `/stage-runner-resume` and existing integration contracts remain backward-compatible.
**Tech Stack:** TypeScript (Node.js ESM), TypeBox (`typebox`), Node `node:test`, Pi Coding Agent extension API, Git CLI, GitHub CLI (`gh`), Rex CLI, chezmoi.

---

## Skills loaded and used
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Required before planning decisions | Selected matching skills and structured this provenance table |
| `resolve-worktree` | `prompt-required` | Required to discover existing `design.md` across worktrees | Ran `lifecycle-git.mjs resolve --glob '**/plans/*/design.md'`; confirmed no upstream redesign design exists |
| `learning-lookup` | `prompt-required` | Required advisory lookup in `/plan` | Queried `Datadog/Learnings.md`; recorded 1 matched chezmoi template-rendering learning (no `.tmpl` files modified here) |
| `chezmoi` | `skill-loader` | Affected files live under `dot_pi/agent/` in the chezmoi source tree | Applied chezmoi source layout, `_`-prefixed helper module naming, and `npm test` / `chezmoi diff` validation rules |
| `codebase-research` | `prompt-required` | Read in this session to inspect consumers and test contracts before planning | Mapped all consumers (`rg`), verified zero external callers outside `stage-runner/`, and checked existing unit/integration test contracts |
| `feature-worktree` | `prompt-required` | Required before writing `plan.md` on a clean feature worktree | Created `maruina/stage-runner-redesign` from `origin/main` via Worktrunk without moving the base checkout |
| `write` | `skill-loader` | Drafting durable Markdown plan artifact | Applied direct, concrete prose and exact symbol/file naming |

### Execution
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Select guidance for Slice 1 | Routed changes to the repository, CLI, and prose skills |
| `feature-worktree` | `prompt-required` | Commit only on the feature branch | Confirmed the plan belongs to the current feature worktree |
| `codebase-research` | `skill-loader` | Handoff and checkpoint behavior spans modules and child processes | Traced tool registration, validation, checkpoint checks, and fixture inputs before editing |
| `chezmoi` | `skill-loader` | The changes affect managed Pi source files | Previewed explicit guidance and prompt targets without applying them |
| `cli-best-practices` | `skill-loader` | `next-slice` must reject invalid input | Used the existing structured `CliError` contract with code `invalid_plan` |
| `write` | `skill-loader` | Clarify the plan and align lifecycle guidance | Separated the readiness gate from live ARP validation and stated the writer placement once |
| `learning-candidates` | `prompt-required` | The managed environment affected test results | Recorded the inherited environment flag and the test evidence |

Slice 2:

| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Select execution guidance | Routed the extraction and ledger update to the applicable skills |
| `codebase-research` | `skill-loader` | Moving helpers affects stage callers and tests | Traced production references and kept the test-facing `_runner.ts` exports |
| `chezmoi` | `skill-loader` | The extension modules are managed source files | Kept `index.ts` as the entrypoint and previewed explicit targets without applying them |
| `write` | `skill-loader` | Update the plan ledger | Recorded the checks and their limits without changing the requirements |

Slice 3:

| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Select execution guidance | Routed the runner, slash command, and documentation changes to the applicable skills |
| `codebase-research` | `skill-loader` | The runner paths share Git, child sessions, and ARP checks | Traced both ARP callers, the command handlers, and the fixture boundaries before editing |
| `cli-best-practices` | `skill-loader` | The refactor changes slash command wiring | Preserved argument checks, consent prompts, model selection, and cancellation behavior |
| `chezmoi` | `skill-loader` | The extension files are managed source | Previewed the changed targets and compared their rendered contents without applying them |
| `diataxis` | `skill-loader` | The operator guide describes stop and lock recovery behavior | Updated the applicable procedures without expanding the guide |
| `write` | `skill-loader` | Update operator guidance and the execution ledger | Stated the observable stop conditions and verification evidence |
| `learning-candidates` | `prompt-required` | Native TypeScript loading rejected the first error class | Recorded the runtime constraint and the focused evidence |

Slice 4:

| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Select execution guidance | Matched skills to the extension, doctor command, and operator guidance |
| `codebase-research` | `skill-loader` | Child and doctor changes cross Git, process, and profile boundaries | Traced the existing seams and checked the normal, design, and ARP paths |
| `cli-best-practices` | `skill-loader` | Doctor reports readiness failures | Kept actionable check names and suppressed credential output |
| `chezmoi` | `skill-loader` | These are managed Pi source files | Previewed explicit targets without applying them |
| `diataxis` | `skill-loader` | The README contains operator procedures | Put readiness and recovery instructions next to the actions they support |
| `write` | `skill-loader` | Update the README, agent instructions, and ledger | Named each check and distinguished local evidence from live validation |
| `learning-candidates` | `prompt-required` | Typecheck rejected the first `spawnRebase` seam | Recorded the overload constraint with the compiler evidence |

## Implementation Contract
### Components Affected
| Component | Files | Responsibility | Verification |
|---|---|---|---|
| Handoff tool & validator | `dot_pi/agent/exact_extensions/stage-runner/_handoff.ts`, `_draft.ts`, `_arp.ts` | Per-stage flat TypeBox schemas for `submit_stage_handoff`; aligned `arp-fix` and `pr-draft` validation; unified `0o600` handoff check | `npm test` (`_handoff.test.ts`, `_runner.test.ts`) |
| Plan parser & preflight | `dot_pi/agent/exact_extensions/stage-runner/_plan.ts` (new), `dot_pi/agent/exact_scripts/lifecycle-git.mjs` | Unfenced-line/slice/checkbox parser; reject `Slice 0` and checkboxes under `## Post-publication validation` | `npm test` (`_runner.test.ts`, `lifecycle-git.test.mjs`) |
| Run lock & evidence primitives | `dot_pi/agent/exact_extensions/stage-runner/_lock.ts` (new) | `acquireRun`, `lockPath`, `prune`, `privateFile`, `evidence`, `safe`, `decode`, and new `sanitizeControlChars` (extracted from `_doctor.ts`'s `sanitize()`) | `npm test` + `npm run typecheck` |
| Child process & handoff runner | `dot_pi/agent/exact_extensions/stage-runner/_child.ts` (new) | `attempt`, `paneArgv`, `workExtensions`, `stageChildExtensions`, `events`, `privatizeSessions`, `WallTimeout`, `handoff`, `validate`, `id`, shared types including `ReviewCall`, `ReviewClock`, `ArpCall` (zero imports from `_arp.ts`) | `npm test` + `npm run test:integration` |
| Git helpers | `dot_pi/agent/exact_extensions/stage-runner/_git.ts` | Add `isDefaultBranch()` helper used by `_doctor.ts` | `npm test` + `npm run typecheck` |
| Plan, design & ARP orchestrators | `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `_design.ts`, `_arp-review.ts`, `_arp.ts`, `index.ts` | Move `anchorFinding`/`acceptFixes` into `_arp.ts`; export `fetchDdtoolToken` from `_arp.ts`; separate `runDesign()` from `supervise()`; decompose stage loop; guard `release()`; split `index.ts` commands; unify ARP fix iteration in `_arp.ts` | `npm run test:all` |
| Startup rebase, doctor & publish | `dot_pi/agent/exact_extensions/stage-runner/_startup.ts`, `_doctor.ts`, `_publish.ts` | Graceful `SIGTERM` before `SIGKILL` on rebase abort; doctor async default-branch, realpath + `lockPath`, `ddtool` ARP auth (reusing `fetchDdtoolToken`), and work-extension checks; `_publish.ts` no-output regression test | `npm run test:all` |
| Prompts & documentation | `dot_pi/agent/exact_prompts/{execute.md,simplify.md,systematic-review.md}`, `dot_pi/agent/exact_scripts/lifecycle-prompts.test.mjs`, `dot_pi/agent/AGENTS.md`, `dot_pi/agent/exact_extensions/stage-runner/README.md` | Align stage-runner ledger/handoff rules, `/stage-runner-resume` working-directory guidance, and module documentation | `npm test` (`lifecycle-prompts.test.mjs`) + `chezmoi --source "$PWD" diff` |

### Key Decisions
- **User-confirmed modular redesign (Option A):** The user explicitly confirmed Option A in the planning alignment gate: preserve the on-disk run bundle format (`run.json`, `startup.json`, `accepted.json`, `completed`, `lock-<sha256>`), decompose `supervise()` and `index.ts` (Task 4), add `ddtool` ARP auth checks to `/stage-runner-doctor`, gate work-only extensions on `profile === "work"`, and remove manual handoff file-write fallbacks from prompts where `submit_stage_handoff` is registered. Rejected alternative: replacing bundle files with a single atomic `state.json` manifest (benefit: cleaner state model and future multi-phase resume; rejected because it breaks backward compatibility with existing bundles and widens blast radius across `_integration.test.ts`).
- **Keep `compute-guardrails.ts` and `context-kit/index.ts` in both profiles:** Both are rendered and active in work and personal profiles. Only `dd-ai-gateway` and `pi-client-session-id` are work-profile-only by purpose (required by Datadog AI Gateway headers); `stageChildExtensions()` gates only those two on `getProfile(env, profilePath) === "work"` and keeps guardrails/context-kit required in both profiles.
- **Keep `_draft.ts` raw-JSON-in-text fallback routed through `validateHandoffPayload`:** Truncate oversized `blocked` reasons (`> 512` UTF-8 bytes) by UTF-8 byte length (keeping surrogate pairs intact so the truncated string plus `"..."` fits within 512 bytes) before wrapping the raw JSON object as `{ schemaVersion: 1, stage: "pr-draft", summary: "fallback", ...data }` and passing it to `validateHandoffPayload()`. This preserves existing `_runner.test.ts` contracts while removing duplicated `title`/`body`/`blocked` validation logic.
- **Keep `_publish.ts` errors free of command output:** Rather than adding redacted stderr to `_publish.ts`, keep `command()` emitting no stdout/stderr (eliminating token-leak risk) and add a regression test asserting that failing `gh`/`git` commands never leak stderr/token text.
- **Keep minimal/untitled slice compatibility in `preflight()`:** Existing tests (`_runner.test.ts:565` titled slice without `### Task 1:`, and `_integration.test.ts:557` untitled `### Slice 1`) exercise minimal plans. `preflight()` blocks only checkboxes under `## Post-publication validation` and `### Slice 0` headings so valid minimal plans continue working while preventing post-publication gates from running as execution tasks.
- **Keep `dot_pi/agent/exact_extensions/stage-runner/index.ts` as the sole extension entrypoint:** All new leaf modules use the `_` prefix so Pi's extension auto-discovery ignores them.

### Implementation Constraints
- Every changed line must live in the chezmoi source tree (`dot_pi/agent/...`), never in rendered `~/.pi/agent/...` targets.
- No circular imports among `dot_pi/agent/exact_extensions/stage-runner/*.ts` (covering `import`, `import type`, `export ... from`, and inline `import("...")` type references). Enforce this strict leaf import order: `_git.ts`, `_handoff.ts`, `_lock.ts` (zero local `./` imports; `_lock.ts` types `acquireRun` with its own `{ cwd: string; root: string; signal: AbortSignal }`) ← `_plan.ts` ← `_child.ts` (zero imports from `_arp.ts`). None of these leaf modules may import `_arp.ts`, `_runner.ts`, `_startup.ts`, `_draft.ts`, `_design.ts`, `_arp-review.ts`, `_doctor.ts`, or `index.ts`.
- Per-stage TypeBox schemas in `_handoff.ts` must remain flat `Type.Object(...)` definitions with no `Type.Union` / `anyOf` (some providers reject `anyOf` in tool schemas).
- Run `npm ci --ignore-scripts` in `dot_pi/agent/` before running tests; keep `dot_pi/agent/node_modules` installed until independent `/verify` completes, then remove it before final closeout (per repository `AGENTS.md`).
- **Stop conditions:** Stop and ask if any change requires altering `~/.pi/agent/lifecycle-runs/` on-disk schema, modifying `models.json.tmpl`, or relaxing a security/provenance check in `_recovery.ts`, `_publish.ts`, or `_arp.ts`.

### Security and Observability Requirements
- `_publish.ts` must never emit `GH_TOKEN`, `GITHUB_TOKEN`, or `gh`/`git` stdout/stderr in error messages.
- `_doctor.ts` `ddtool` ARP auth check must reuse `_arp.ts`'s `fetchDdtoolToken()` (or equivalent non-printing check) and never print or store the token value.
- All handoff files must be private `0o600` regular files (`(st.mode & 0o777) === 0o600`, `nlink === 1`, `uid === getuid()`, size `<= 64 KiB`).
- `safe()` (ASCII-only, 500-char cap) remains unchanged for machine/log-safe error strings; new `sanitizeControlChars()` (extracted from `_doctor.ts`'s `sanitize()`) neutralizes control characters (`\x00-\x1f`, `\x7f-\x9f`) while preserving valid UTF-8 display text.

### Failure Modes to Handle
- **Agent submits invalid `arp-fix` handoff (e.g., untrimmed `changeSummary.length > 1024`, duplicate finding ID, or non-40-char SHA):** `submit_stage_handoff` rejects immediately during the child turn so the agent can self-correct instead of exiting and failing post-exit.
- **Plan contains checkboxes under `## Post-publication validation` or `### Slice 0`:** `preflight()` fails before lock acquisition or confirmation; `lifecycle-git.mjs lint-plan` and `next-slice` reject `Slice 0`.
- **Startup `git rebase` canceled or timed out:** `_startup.ts` sends `SIGTERM` to `-child.pid`, waits up to 3 seconds for clean exit (allowing Git to remove `.git/index.lock`), and sends `SIGKILL` only if still alive before running `git rebase --abort`.
- **`release()` throws during `supervise()` or `_arp-review.ts` unwind:** On the success path, throw the `release()` error so a stale or broken lock is never ignored. On the error path, append the `release()` failure and lock path to the primary error without masking the primary stop reason or evidence directory path.
- **Missing work-profile extension (`dd-ai-gateway` or `pi-client-session-id`):** `stageChildExtensions()` includes them unconditionally when `getProfile(env, profilePath) === "work"` (instead of silently dropping via `fs.existsSync`), while `_doctor.ts` verifies their presence on disk in the work profile. Guardrails (`compute-guardrails.ts`) and `context-kit/index.ts` remain required in both profiles.

### Rollout and Rollback
- **Owner:** `@maruina`
- **Rollout:** Follow `stage-runner/README.md` (`Install or roll back verified publication`): stop active runs, run `npm run test:all` in `dot_pi/agent/`, preview explicit changed targets with `chezmoi --source "$PWD" diff`, apply only reviewed targets, restart Pi, and run `/stage-runner-doctor`.
- **Rollback:** Stop active runs, confirm child exit, revert the PR commit on `main`, reapply the explicit target files via `chezmoi apply`, and restart Pi. Because `exact_extensions/stage-runner/` is not an `exact_` directory, `chezmoi apply` leaves `_lock.ts`, `_plan.ts`, and `_child.ts` in `~/.pi/agent/extensions/stage-runner/` after a revert; they are unused and harmless because Pi ignores `_`-prefixed files, and can be deleted manually if desired. Existing run bundles remain readable.

### Test Strategy
- **Unit & contract seam (`npm test` in `dot_pi/agent/`):** `_handoff.test.ts`, `_runner.test.ts`, `_index.test.ts`, `_doctor.test.ts`, `lifecycle-git.test.mjs`, `lifecycle-prompts.test.mjs`. Cover per-stage flat schemas, `arp-fix`/`pr-draft` parity (including multi-byte oversized blocked fallback), `preflight()` post-publication checkboxes and `Slice 0`, `buildExecutePrompt()` active slice formatting, static import-cycle check (all import/re-export/inline-import forms), `SIGTERM`-before-`SIGKILL` abort helper via `spawnRebase` seam, `runDoctor` default-branch/realpath-lock/`checkArpToken`/work-extension checks, personal-profile guardrails retention, and `_publish.ts` no-output regression.
- **Typecheck (`npm run typecheck`):** `tsc -p tsconfig.json` in `dot_pi/agent/`.
- **Integration seam (`npm run test:integration`):** `_integration.test.ts` (real Git + fixture Pi/Rex/gh/ssh) and `worktrunk/activity.test.ts`. Run on every contract and refactor slice (Tasks 1, 2, 3, 4, 5, 6, 8) per repository `AGENTS.md`. Cover `readCheckpoint()` warning event, multi-finding `needs-operator` reporting in shared ARP loop (including when `candidate === prev`), `release()` failure behavior on success and error paths, and unchanged end-to-end execute/resume/design/ARP contracts.
- **Full gate (`npm run test:all`):** Runs unit, integration, typecheck, and smoke checks.

### Validation Limits
- Fixture-based tests prove Git, Rex protocol, GitHub CLI, and ARP HTTP contracts deterministically, but do not prove live GitHub SSH/API authentication, live `ddtool` token issuance, or live ARP server behavior The pre-use check below confirms readiness and startup wording only. A separate check on an authorized test PR confirms live ARP review capture and settlement.
- `_rex-wait.test.mjs` requires `PI_STAGE_RUNNER_REX_SMOKE=1` against a real Rex server and is skipped in routine `npm run test:all` (accepted existing limit; this plan does not modify Rex wait logic).

### Advisory Learning Lookup
- Queried Obsidian `Datadog/Learnings.md` via `learn-evidence.mjs learning-sections` (`stage-runner`, `handoff`, `lifecycle`, `arp`, `chezmoi`).
- Matched 1 section: `Render piped chezmoi templates against an initialized config, not --init` (`2026-07-15`). Not triggered here because this plan modifies no `.tmpl` files.

## Acceptance Criteria
### Requirement: Stage-scoped handoff schema and single-source validation
The system SHALL register a flat stage-specific parameter schema in `submit_stage_handoff`, keep payload shape validation centralized in `_handoff.ts`, and delegate shape validation from `_arp.ts` (`partitionFindingFixes`, checking only finding-ID membership and coverage) and `_draft.ts` to `_handoff.ts`.

#### Scenario: Stage-scoped tool schema hides unrelated stage fields
- GIVEN a child Pi session with `PI_STAGE_RUNNER_STAGE=execute` and `PI_STAGE_RUNNER_HANDOFF` set
- WHEN `stageRunnerHandoff()` registers `submit_stage_handoff`
- THEN the registered parameter schema is a flat `Type.Object` containing only `summary`, `status`, and `blocker`, and omits `title`, `body`, `blocked`, `reviewedBlob`, `designPath`, `planPath`, and `findings`

#### Scenario: `arp-fix` validation rejects oversized `changeSummary` and duplicate IDs inside `submit_stage_handoff`
- GIVEN a child Pi session with `PI_STAGE_RUNNER_STAGE=arp-fix`
- WHEN `submit_stage_handoff` is called with untrimmed `changeSummary.length > 1024`, duplicate finding IDs, or a 64-character SHA
- THEN `submit_stage_handoff` throws a validation error before writing `handoff.json`, matching `partitionFindingFixes()`

#### Scenario: `_draft.ts` raw-JSON fallback truncates oversized multi-byte `blocked` reasons by UTF-8 bytes and validates via `validateHandoffPayload`
- GIVEN a drafting child returning a raw JSON `{ "blocked": "<600-byte multi-byte reason>" }` message without calling `submit_stage_handoff`
- WHEN `prepareDraft()` processes the reply
- THEN it truncates the blocked reason by UTF-8 byte length (keeping surrogate pairs intact so the truncated value fits within 512 UTF-8 bytes), wraps it with `{ schemaVersion: 1, stage: "pr-draft", summary: "fallback", blocked }`, validates via `validateHandoffPayload()`, and throws `DraftError` with `drafting blocked:`

#### Scenario: Negative — valid `execute` and `arp-fix` payloads still succeed
- GIVEN a valid `execute` (`{ summary, status: "success" }`) or `arp-fix` (`{ summary, findings: [{ id: 1, disposition: "fixed", fixSha: "<40-hex>", changeSummary: "ok" }] }`) payload
- WHEN `submit_stage_handoff` executes
- THEN it atomically writes a `0o600` JSON file that `handoff()` accepts

### Requirement: Unified `0o600` handoff enforcement
The system SHALL require mode `(st.mode & 0o777) === 0o600` for every handoff stage in `handoff()`.

#### Scenario: Non-`0600` handoff file rejected for `execute`
- GIVEN an `execute` handoff file with mode `0o700`
- WHEN `handoff(file, "execute")` reads it
- THEN it throws an error rejecting the permissions

#### Scenario: Negative — `0o600` handoff file accepted
- GIVEN an `execute` handoff file with mode `0o600` written by `submit_stage_handoff`
- WHEN `handoff(file, "execute")` reads it
- THEN it returns the validated payload

### Requirement: Structural plan preflight, slice context, and prompt contract alignment
The system SHALL reject checkboxes under `## Post-publication validation` and `### Slice 0` in `preflight()` and `lifecycle-git.mjs`, pass the active slice into the `/execute` prompt, emit a warning when `readCheckpoint()` fails after an accepted slice, and align lifecycle prompts and `AGENTS.md` with runner behavior.

#### Scenario: Post-publication checkbox blocks `preflight()`
- GIVEN a `plan.md` containing `- [ ] Check prod metrics` under `## Post-publication validation`
- WHEN `preflight()` validates the plan
- THEN `preflight()` throws before lock acquisition or confirmation

#### Scenario: `Slice 0` rejected consistently in `preflight()` and `lifecycle-git.mjs`
- GIVEN a `plan.md` containing `### Slice 0: Setup`
- WHEN `preflight()`, `lifecycle-git.mjs lint-plan`, or `lifecycle-git.mjs next-slice` parses the plan
- THEN `preflight()` throws, `lint-plan` reports `ok: false`, and `next-slice` exits with a `CliError` instead of returning Slice 0

#### Scenario: `/execute` prompt includes active slice, prompts align on writer placement and omit manual JSON-write fallback, and `readCheckpoint()` failure warns
- GIVEN a titled grouped plan with active `### Slice 1: First`, the updated lifecycle prompts, and an accepted slice whose checkpoint fails `readCheckpoint()` (for example, due to a lingering `**In progress**` marker)
- WHEN `buildExecutePrompt()` constructs the `/execute` prompt, `/stage-runner` accepts the slice, and `lifecycle-prompts.test.mjs` validates prompts
- THEN the `/execute` prompt names Slice 1 (`First`), the runner emits a `message` warning event with the checkpoint refusal reason (for titled-slice plans only), `execute.md` specifies one writer-ledger placement (`**Execution writer:** <id>` inside the completed slice, with skill provenance under `### Execution` without that marker) and prohibits leaving `**In progress**` in committed slices, and `execute.md`/`simplify.md`/`systematic-review.md` require `submit_stage_handoff` without advertising a manual file-write fallback

#### Scenario: Negative — minimal untitled slice plan still passes `preflight()`
- GIVEN a valid unstarted plan with `### Slice 1` and `- [ ] real task` (and fenced example checkboxes)
- WHEN `preflight()` validates the plan
- THEN `preflight()` succeeds without error

### Requirement: Cycle-free modular architecture
The system SHALL organize `stage-runner/*.ts` with zero circular imports (including type-only, re-export, and inline `import()` forms), separate `runDesign()` from `supervise()`, separate `index.ts` command handlers, and share one ARP fix iteration helper between `/stage-runner` and `/arp-review`.

#### Scenario: Static import graph has no cycles
- GIVEN all non-test `.ts` files under `dot_pi/agent/exact_extensions/stage-runner/`
- WHEN the import-graph test parses `import`, `import type`, `export ... from`, and inline `import("./...")` references
- THEN zero strongly connected cycles exist

#### Scenario: Shared ARP loop reports all `needs-operator` reasons in both `/stage-runner` and `/arp-review`
- GIVEN an `arp-fix` handoff marking two findings as `needs-operator` (including when the child made no commit so `candidate === prev`)
- WHEN either `/stage-runner` or `/arp-review` processes the handoff
- THEN the runner stops before pushing and includes both finding IDs and sanitized, capped reasons in the error message

#### Scenario: Negative — existing `/stage-runner`, `/stage-runner-resume`, `/stage-runner-design`, and `/arp-review` flows remain green
- GIVEN the existing `_integration.test.ts` and `_index.test.ts` suites
- WHEN `npm run test:all` runs
- THEN every existing scenario passes without changing the on-disk run bundle format

### Requirement: Operational hardening for rebase abort, doctor checks, profile extensions, and publish secrecy
The system SHALL terminate `git rebase` with `SIGTERM` before `SIGKILL`, align `/stage-runner-doctor` with runner invariants, keep guardrails/context-kit in both profiles while gating work-only extensions on `profile === "work"`, and keep `_publish.ts` errors free of command output.

#### Scenario: Startup rebase tries `SIGTERM` before `SIGKILL`
- GIVEN an in-flight `git rebase` in `_startup.ts` that receives an abort signal
- WHEN the abort handler runs
- THEN it sends `SIGTERM` to `-child.pid` first and escalates to `SIGKILL` only if the child does not exit within the grace window

#### Scenario: `/stage-runner-doctor` detects non-`main` default branches, realpath locks, missing work extensions, and ARP token failures
- GIVEN a repository whose `origin/HEAD` is `origin/trunk` (checked out on `trunk`), or a work-profile `ddoghq/*` branch where `ddtool auth token` fails or `dd-ai-gateway` is missing
- WHEN `runDoctor()` runs
- THEN `Worktree` warns that `trunk` is the default branch, `Worktree lock` checks `lockPath(realpath(root), realpath(topLevel))`, and `ARP auth` / work-extension checks fail without printing any token

#### Scenario: Personal-profile children retain `compute-guardrails.ts` and `context-kit/index.ts`
- GIVEN `profile === "personal"`
- WHEN `stageChildExtensions(env, "execute", profilePath)` runs
- THEN the returned list includes `compute-guardrails.ts` and `context-kit/index.ts` and omits `dd-ai-gateway` and `pi-client-session-id`

#### Scenario: Negative — `_publish.ts` emits no command stdout/stderr or token on failure
- GIVEN a failing `gh` or `git` command in `_publish.ts` whose stderr contains a secret token
- WHEN `publisher().inspect()` or `publish()` throws
- THEN the error contains only `${bin} ${args[0]} failed` and never includes stderr or the token

## Execution Plan
### Slice 1: Handoff & plan-contract hardening
**Execution writer:** openai/gpt-6.2-sol

### Task 1: Scope `submit_stage_handoff` schemas per stage and align `arp-fix`/`pr-draft` validation
**Delivers:** Flat stage-specific TypeBox parameter schemas in `_handoff.ts`, aligned `arp-fix` validation (40-char SHA, untrimmed `changeSummary.length <= 1024`, unique IDs), unified `0o600` handoff mode check, and deduplicated `_draft.ts` fallback validation.
**Blocked by:** None
**Traces to:** Requirement: Stage-scoped handoff schema and validation parity; Requirement: Unified `0o600` handoff enforcement
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_handoff.ts`, `dot_pi/agent/exact_extensions/stage-runner/_handoff.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_arp.ts`, `dot_pi/agent/exact_extensions/stage-runner/_draft.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [x] Install dependencies in `dot_pi/agent/` with `npm ci --ignore-scripts` if `dot_pi/agent/node_modules` is absent.
- [x] Add failing unit tests in `_handoff.test.ts` and `_runner.test.ts` covering: flat per-stage parameter keys (no `anyOf`) checked for every stage against `validateHandoffPayload` (`execute`/`simplify`: `summary, status, blocker`; `verify`: `summary, status, findings`; `startup-check`: `summary, status, head, planBlob, reason`; `arp-fix`: `summary, findings`; `pr-draft`: `summary, title, body, blocked`; `design-draft`: `summary, designPath, draftCommit`; `design-review`: `summary, status, reviewedBlob, questions`; `design-plan`: `summary, planPath, planCommit`), `arp-fix` rejection of untrimmed `changeSummary.length > 1024`, duplicate finding IDs, and 64-char SHAs in `submit_stage_handoff`, `_draft.ts` raw-JSON oversized multi-byte `blocked` fallback (>512 UTF-8 bytes), and `handoff()` rejecting `0o700` for `execute`.
- [x] Update `_handoff.ts` to select a flat stage-specific `Type.Object(...)` schema (no `Type.Union`) keyed by `typedStage`, tighten `validateHandoffPayload("arp-fix")` to enforce 40-hex SHA, untrimmed `changeSummary.length <= 1024`, and unique positive integer IDs, and export a shared shape-validation helper so `partitionFindingFixes()` in `_arp.ts` delegates shape checks to `_handoff.ts` and checks only membership and coverage of the known finding IDs.
- [x] Update `_draft.ts` `accept()` fallback to truncate oversized `blocked` reasons by UTF-8 byte length (keeping surrogate pairs intact within 512 UTF-8 bytes including `"..."`), wrap the raw object as `{ schemaVersion: 1, stage: "pr-draft", summary: "fallback", ...data }`, and validate via `validateHandoffPayload()` while preserving exact allowed-key checks.
- [x] Update `handoff()` in `_runner.ts` to require `(st.mode & 0o777) === 0o600` for all stages.
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all unit, integration, and typecheck checks to pass.
- [x] Commit with `fix(stage-runner): scope handoff schemas per stage and align validation`.

Verification: The first `npm test` inherited `PI_STAGE_RUNNER_CHILD` and skipped normal extension hooks. With that variable unset for the unit and integration commands, 436 unit tests and 150 integration tests passed. Typecheck passed.

### Task 2: Align plan preflight, slice parsing, and prompt/documentation contracts
**Delivers:** `preflight()` rejects `Slice 0` and checkboxes under `## Post-publication validation` (`lint-plan` already rejects the latter) and `lifecycle-git.mjs` rejects `Slice 0`; `buildExecutePrompt()` includes the active slice number/title; `readCheckpoint()` failures on titled-slice plans emit a warning event; `execute.md` uses one unambiguous `**Execution writer**` location; `simplify.md`, `systematic-review.md`, `_arp.ts`, `_design.ts`, and `AGENTS.md` are consistent with runner behavior.
**Blocked by:** Task 1
**Traces to:** Requirement: Structural plan preflight, slice context, and prompt contract alignment
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_scripts/lifecycle-git.mjs`, `dot_pi/agent/exact_scripts/lifecycle-git.test.mjs`, `dot_pi/agent/exact_prompts/execute.md`, `dot_pi/agent/exact_prompts/simplify.md`, `dot_pi/agent/exact_prompts/systematic-review.md`, `dot_pi/agent/exact_scripts/lifecycle-prompts.test.mjs`, `dot_pi/agent/exact_extensions/stage-runner/_arp.ts`, `dot_pi/agent/exact_extensions/stage-runner/_design.ts`, `dot_pi/agent/AGENTS.md`

- [x] Add failing tests in `_runner.test.ts`, `_integration.test.ts`, `lifecycle-git.test.mjs`, and `lifecycle-prompts.test.mjs` verifying: checkboxes under `## Post-publication validation` fail `preflight()`; `### Slice 0: Setup` fails `preflight()` and `lint-plan` and throws a `CliError` in `next-slice`; minimal untitled slice plans still pass `preflight()`; `buildExecutePrompt()` includes the active slice number/title; `readCheckpoint()` failure after an accepted titled slice emits a warning `message` event (in `_integration.test.ts`); `execute.md` places `**Execution writer:** <id>` only inside the completed slice (failing if conflicting ledger rules coexist); and `execute.md`/`simplify.md`/`systematic-review.md` omit the manual JSON-file write fallback.
- [x] Update `preflight()` in `_runner.ts` to reject unfenced checkboxes under `## Post-publication validation` and `### Slice 0` headings; extract pure `buildExecutePrompt()` including active slice number and title (when present); emit a `message` warning event when `readCheckpoint()` fails after an accepted slice on a titled-slice plan (`activeSlice(initial)` is defined).
- [x] Update `lintPlan()` and `nextSlice()` in `lifecycle-git.mjs` to require `number > 0` for `### Slice N:`, adding and throwing a `CliError` with code `'invalid_plan'` in `nextSlice()` on `Slice 0`.
- [x] Update `execute.md` (`## Stage runner`, `## Workflow` step 10, and `## Plan Updates`) so there is one unambiguous writer-ledger rule: record `**Execution writer:** <id>` inside the completed slice before committing, keep skill provenance under `### Execution` under `## Skills loaded and used` without any `**Execution writer**` line, and never leave `**In progress**` markers in committed slices. Remove manual JSON-file write fallback wording from `execute.md`, `simplify.md`, `systematic-review.md`, `_arp.ts`, and `_design.ts`. Update `dot_pi/agent/AGENTS.md` so `/stage-runner-resume` matches `stage-runner/README.md` (runnable from `main` checkout).
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all unit, prompt, script, integration, and typecheck checks to pass.
- [x] Commit with `fix(stage-runner): harden plan preflight and align lifecycle prompt contracts`.

Verification: The first integration run exposed a design fixture that parsed the removed manual-write instruction. The fixture now reads the managed handoff environment variables. The final run passed 439 unit tests (4 skipped), 151 integration tests, and typecheck with `PI_STAGE_RUNNER_CHILD` unset for the test commands. `chezmoi diff` previewed the three changed prompts and `dot_pi/agent/AGENTS.md`; no targets were applied.

### Slice 2: Leaf-module extraction & cycle-free imports
**Execution writer:** openai/gpt-6.2-sol

### Task 3: Extract `_lock.ts`, `_plan.ts`, and `_child.ts` leaf modules, move ARP helpers to `_arp.ts`, and remove all circular imports
**Delivers:** Cycle-free dependency graph across `stage-runner/*.ts`, shared `sanitizeControlChars()` and `isDefaultBranch()` helpers, and a static import-cycle guard test covering all import forms.
**Blocked by:** Task 2
**Traces to:** Requirement: Cycle-free modular architecture
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_lock.ts`, `dot_pi/agent/exact_extensions/stage-runner/_plan.ts`, `dot_pi/agent/exact_extensions/stage-runner/_child.ts`, `dot_pi/agent/exact_extensions/stage-runner/_git.ts`, `dot_pi/agent/exact_extensions/stage-runner/_arp.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_startup.ts`, `dot_pi/agent/exact_extensions/stage-runner/_draft.ts`, `dot_pi/agent/exact_extensions/stage-runner/_design.ts`, `dot_pi/agent/exact_extensions/stage-runner/_arp-review.ts`, `dot_pi/agent/exact_extensions/stage-runner/_doctor.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [x] Add a failing unit test in `_runner.test.ts` that scans all non-test `dot_pi/agent/exact_extensions/stage-runner/*.ts` files for relative `./` references in `import`, `import type`, `export ... from`, and inline `import("./...")` expressions and asserts zero strongly connected cycles (confirm it fails on the current circular imports).
- [x] Create `_lock.ts` (zero local `./` imports: `acquireRun` typed with `{ cwd: string; root: string; signal: AbortSignal }`, `lockPath`, `prune`, `privateFile`, `evidence`, `evidenceStat`, `privateDirectory`, `safe`, `decode`, `objectId`, `runIdPattern`, and new `sanitizeControlChars()` extracted from `_doctor.ts`'s `sanitize()` while keeping `safe()` unchanged), `_plan.ts` (`unfencedLines`, `unchecked`, `completedTasks`, `activeSlice`, `sliceTaskProgress`, `sliceBoundary`, `preflight`), and `_child.ts` (`DEFAULT_WALL_MS`, `attempt`, `paneArgv`, `workExtensions`, `stageChildExtensions`, `events`, `privatizeSessions`, `WallTimeout`, `handoff`, `validate`, `id`, shared `Choice`/`Phase`/`RunnerEvent`/`Options`/`ReviewCall`/`ReviewClock`/`ArpCall` types — importing only from `_lock.ts`/`_handoff.ts` and never `_arp.ts`). Move `anchorFinding` and `acceptFixes` into `_arp.ts` and re-export `ReviewCall`/`ReviewClock` from `_arp.ts` via `import type` / `export type` from `_child.ts`. Add `isDefaultBranch(branch, defaultBranch)` to `_git.ts` defined as `["main", "master", defaultBranch].includes(branch)`.
- [x] Update `_startup.ts`, `_draft.ts`, `_design.ts`, `_arp-review.ts`, `_doctor.ts`, `_arp.ts` (replacing inline `import("./_runner.ts")` with `import type { Options, ReviewCall, ReviewClock, ArpCall } from "./_child.ts"`), `index.ts`, and `_runner.ts` to import only downward from leaf modules. Re-export existing test-facing helpers from `_runner.ts` so existing tests stay compatible without churn.
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect the new cycle-detection test, all unit/integration tests, and typecheck to pass.
- [x] Commit with `refactor(stage-runner): extract leaf modules and eliminate circular imports`.

Verification: The focused cycle test failed on `_arp.ts` → `_runner.ts` → `_arp.ts` before extraction and passed after extraction. With `PI_STAGE_RUNNER_CHILD` unset for the test commands, 440 unit tests passed (4 skipped). The first integration command reached the tool timeout; the full rerun passed all 151 integration tests. Typecheck passed. `chezmoi diff` previewed all 13 changed extension targets, and `chezmoi cat` matched the source for each target without applying it.

Scope: `_child.ts` keeps the existing `qualifiedId()` dependency outside `stage-runner/`. Its only imports within `stage-runner/` are `_handoff.ts` and `_lock.ts`. The extraction does not change the run bundle format or the documented commands. Doctor behavior changes and their documentation remain in Slice 4.

### Slice 3: Decompose `supervise()`, `index.ts`, and unify the ARP loop
**Execution writer:** openai/gpt-6.2-sol

### Task 4: Separate `runDesign()` from `supervise()`, decompose stage helpers, and split `index.ts` command handlers
**Delivers:** Dedicated `runDesign()` entrypoint without `"brief" in o` union guards, decomposed stage functions and error-safe `release()` in `_runner.ts`, and separate per-command handlers in `index.ts`.
**Blocked by:** Task 3
**Traces to:** Requirement: Cycle-free modular architecture
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_lock.ts`, `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [x] Add failing tests in `_runner.test.ts` verifying both `release()` failure paths via a shared `finalizeRun()` / guarded-release helper in `_lock.ts`: on the success path a `release()` error is thrown, and on the error path the `release()` error and lock path are appended to the primary error without masking it.
- [x] Separate `runDesign()` in `_runner.ts` so it validates the feature branch, calls `acquireRun()`, writes `run.json`, and calls `designStages()` directly; narrow `supervise()` to `Options` only.
- [x] Extract the `while (true)` body in `supervise()` into named helper functions (e.g. `runExecuteWithAutoResume`, `runStageAttempt`, `runRecoveryAndAccept`, `publishAndReview`) and use the guarded `release()` helper in `finally` (throwing on success, appending lock failure detail to the primary error on failure).
- [x] Split `index.ts`'s multiplexed `command(kind)` factory into dedicated handlers (`handlePlanCommand`, `handleResumeCommand`, `handleDesignCommand`, `handleArpReviewCommand`) sharing new `runExclusive()` and `selectModel()` helpers; replace `maxHeads !== undefined` branching with explicit per-command wiring.
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all unit, integration, and typecheck checks to pass.
- [x] Commit with `refactor(stage-runner): split supervise, runDesign, and index command handlers`.

Verification: The focused release test failed before `finalizeRun()` existed and passed after implementation. The first unit run caught plan-path resolution before model selection; the cancellation test passed after restoring the original order. The full unit, integration, and typecheck rerun passed with `PI_STAGE_RUNNER_CHILD` unset for the test commands.

### Task 5: Unify the ARP fix/review iteration helper across `_runner.ts` and `_arp-review.ts`
**Delivers:** One shared `runArpFixIteration()` helper in `_arp.ts` used by both `/stage-runner` and `/arp-review`, adopting one consistent check order and routing every `needs-operator` finding ID and reason through `failure(error, detail)` so IDs are never truncated by `safe()`.
**Blocked by:** Task 4
**Traces to:** Requirement: Cycle-free modular architecture
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_arp.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_arp-review.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [x] Add failing tests in `_runner.test.ts` verifying: `runArpFixIteration()` reports all `needs-operator` finding IDs and sanitized reasons even when the child made no commit (`candidate === prev`) and routes them through the uncapped `detail` channel so IDs survive `safe()`; a non-descendant candidate fails before the handoff is read; and `_arp-review.ts` uses the same guarded `release()` helper from `_lock.ts` (throws on success, appends lock failure on error).
- [x] Extract `runArpFixIteration()` in `_arp.ts` adopting this deliberate unified order for both callers: (1) when `candidate !== prev`, verify `git merge-base --is-ancestor prev candidate`; (2) run the optional `plan.md`-unchanged hook (runner only); (3) read and partition `handoff.json` via `partitionFindingFixes()`; (4) if any finding is `needs-operator`, return or throw a typed error carrying the uncapped sanitized operator detail so both `_runner.ts` and `_arp-review.ts` pass it as the `detail` argument of `failure(error, detail)`; (5) call `acceptFixes()`.
- [x] Wire both `_runner.ts` (with its `plan.md`-unchanged hook) and `_arp-review.ts` through `runArpFixIteration()`, and wire `_arp-review.ts`'s `finally` block through the guarded `release()` helper from `_lock.ts`.
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all unit, integration, and typecheck checks to pass.
- [x] Commit with `refactor(stage-runner): share ARP fix iteration helper across runner and arp-review`.

Verification: Focused tests failed before the shared ARP helper existed and exposed the lost primary error in `/arp-review` and the lost finding reasons in `/stage-runner`. The first reruns exposed a Node strip-only syntax error and a fixture assertion that read `main` instead of the feature worktree. Both were corrected. `npm test` passed 443 tests (4 skipped), `npm run test:integration` passed 153 tests, typecheck passed, and `npm run test:all` passed on the Slice 3 candidate. Test commands unset `PI_STAGE_RUNNER_CHILD` so they also exercise parent extension hooks.

Scope: `_integration.test.ts` tests standalone lock release against filesystem permissions at the real run boundary instead of inspecting caller source in `_runner.test.ts`. The fixture verifies both a successful run that cannot release its lock and a failed run that must report both operator reasons and the lock failure. The two permission cases skip when run as root; neither skipped in this run. `index.ts` keeps the full operator detail when it displays `ArpOperatorError`, while preserving the existing limit for other plan errors. The README describes the new stop reasons; both `AGENTS.md` files remain accurate for this slice. `chezmoi diff` previewed all nine changed managed files, and `chezmoi cat` matched each to its source without applying it. The run bundle format and publication checks did not change. The live readiness and ARP checks remain pending.

### Slice 4: Operational hardening, docs, and final verification
**Execution writer:** openai/gpt-6.2-sol

### Task 6: Harden `_startup.ts` rebase termination, `_doctor.ts`, profile-gated extensions, and `_publish.ts` secrecy regression
**Delivers:** Graceful `SIGTERM`→`SIGKILL` rebase abort in `_startup.ts`, accurate async default-branch/realpath-lock/`ddtool`/work-extension checks in `_doctor.ts`, profile-gated work-only extensions (preserving guardrails/context-kit in both profiles), and `_publish.ts` no-output secrecy test.
**Blocked by:** Task 5
**Traces to:** Requirement: Operational hardening for rebase abort, doctor checks, profile extensions, and publish secrecy
**Files:** `dot_pi/agent/exact_extensions/stage-runner/_startup.ts`, `dot_pi/agent/exact_extensions/stage-runner/_doctor.ts`, `dot_pi/agent/exact_extensions/stage-runner/_doctor.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_child.ts`, `dot_pi/agent/exact_extensions/stage-runner/_arp.ts`, `dot_pi/agent/exact_extensions/stage-runner/_design.ts`, `dot_pi/agent/exact_extensions/stage-runner/_publish.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [x] Add failing tests covering: `_doctor.ts` warning on a non-`main`/`master` default branch (`trunk`) in both `Worktree` and `GitHub target` checks, failing with `"Cannot establish origin default branch"` when `origin` exists without `refs/remotes/origin/HEAD`, passing `Worktree lock` when `input.root` does not exist yet (ENOENT), realpathing `input.root` when it exists, failing when `checkArpToken` fails on an ARP-eligible repo (without printing token text), and failing when `dd-ai-gateway` or `pi-client-session-id` is missing in `work` profile; `_child.ts` including `dd-ai-gateway` + `pi-client-session-id` + `compute-guardrails.ts` + `context-kit/index.ts` for `work` profile, and keeping `compute-guardrails.ts` + `context-kit/index.ts` (while omitting `dd-ai-gateway` and `pi-client-session-id`) for `personal` profile; `_startup.ts` sending `SIGTERM` before `SIGKILL` on rebase abort via a `spawnRebase` + short `rebaseTermGraceMs` seam with a fake child that ignores `SIGTERM`; and `_publish.ts` emitting no command stderr or token text on `gh`/`git` failure.
- [x] Update `_startup.ts` `StartupRebaseParams` to accept optional `spawnRebase` (defaulting to `spawn`) and `rebaseTermGraceMs` (defaulting to `3000`), sending `SIGTERM` to `-child.pid` first and escalating to `SIGKILL` only after the grace timer fires, clearing the timer on `close`.
- [x] Export `fetchDdtoolToken()` from `_arp.ts` and the work-extension path helper (`workExtensions`) from `_child.ts`. Add optional `checkArpToken?: (signal: AbortSignal) => Promise<void>` to `DoctorInput` in `_doctor.ts` (defaulting to `async (sig) => { await fetchDdtoolToken(env, sig); }`). Update `_doctor.ts` to resolve `origin/HEAD` asynchronously via `execCommand("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], ...)` (stripping `^origin/`, failing with `"Cannot establish origin default branch"` when `origin` exists without `origin/HEAD`), pass it to `isDefaultBranch()` (`["main", "master", defaultBranch].includes(branch)`) for both `Worktree` and `GitHub target` checks, realpath `input.root` when it exists (passing lock check if `input.root` does not exist yet) before calling `lockPath()` from `_lock.ts`, check `workExtensions(env, false)` presence on disk when `profile === "work"`, and invoke `checkArpToken(signal)` when `target.review` is `true`.
- [x] Pass optional `profilePath` through `attempt()` (`Pick<Options, ... | "profilePath">`) and `DesignOptions`. Update `stageChildExtensions(env, stage, profilePath)` in `_child.ts` so `dd-ai-gateway` and `pi-client-session-id` are gated on `getProfile(env, profilePath) === "work"` (included unconditionally in `work`, omitted in `personal`), while `compute-guardrails.ts` and `context-kit/index.ts` remain included in both profiles.
- [x] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all unit, integration, and typecheck checks to pass.
- [x] Commit with `fix(stage-runner): harden rebase abort, doctor checks, and profile-gated extensions`.

Verification: Focused tests failed for the missing doctor, profile, and signal behavior. The publisher tests passed against the existing `inspect()` behavior, so `_publish.ts` did not change. The first implementation run identified outdated doctor stubs and an overly broad spawn type. After those corrections, all 15 focused tests passed. `npm test` passed 455 tests (4 skipped), and typecheck passed. The first integration run reached the tool timeout; the full rerun passed all 153 tests. After a test-only cleanup, the signal and import-cycle tests and typecheck passed again. Test commands unset `PI_STAGE_RUNNER_CHILD` to exercise parent extension hooks. `_child.ts` reuses `getProfile()` from the shared extension directory; its stage-runner imports still point only to `_lock.ts` and `_handoff.ts`.

### Task 7: Update documentation and `AGENTS.md` for redesigned `stage-runner`
**Delivers:** Accurate `stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, and repository `AGENTS.md` reflecting updated doctor checks, handoff rules, and module boundaries.
**Blocked by:** Task 6
**Traces to:** Requirement: Operational hardening for rebase abort, doctor checks, profile extensions, and publish secrecy; Requirement: Stage-scoped handoff schema and validation parity
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, `AGENTS.md`

- [x] Inspect `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, and root `AGENTS.md` for any stale descriptions of `/stage-runner-doctor`, handoff submission, `/stage-runner-resume`, or `stage-runner` architecture; update affected sections (or record in the ledger why root `AGENTS.md` needs no change). A failing unit test is not practical for prose documentation; validation uses `lifecycle-prompts.test.mjs` and explicit `chezmoi diff`.
- [x] Run `cd dot_pi/agent && npm test` (including `lifecycle-prompts.test.mjs`) and `chezmoi --source "$(git rev-parse --show-toplevel)" diff ~/.pi/agent/extensions/stage-runner/README.md ~/.pi/agent/AGENTS.md`; expect clean prompt tests and only intended diff lines.
- [x] Commit with `docs(stage-runner): align README and AGENTS guidance with redesigned runner`.

Verification: `npm test` passed 455 tests with 4 expected skips. The eight prompt contract tests passed again after naming the README explicitly in `dot_pi/agent/AGENTS.md`. The explicit `chezmoi diff` showed only intended feature changes, including the earlier resume and lock guidance. The root `AGENTS.md` already points to the README for the rollout gate and recovery, and its entrypoint and testing rules remain accurate.

### Task 8: Final verification
**Delivers:** Full pre-publication verification evidence across unit, integration, typecheck, smoke, and explicit chezmoi diff checks.
**Blocked by:** Tasks 1-7
**Traces to:** All acceptance criteria
**Files:** `dot_pi/agent/exact_extensions/stage-runner/`, `dot_pi/agent/exact_prompts/`, `dot_pi/agent/exact_scripts/`, `dot_pi/agent/AGENTS.md`

- [x] Run `cd dot_pi/agent && npm run test:all`; expect unit, integration, typecheck, and smoke suites to pass with 0 failures.
- [x] Run `chezmoi --source "$(git rev-parse --show-toplevel)" diff` against each explicit changed target file under `~/.pi/agent/extensions/stage-runner/` (`_lock.ts`, `_plan.ts`, `_child.ts`, `_runner.ts`, `_handoff.ts`, `_startup.ts`, `_draft.ts`, `_design.ts`, `_arp.ts`, `_arp-review.ts`, `_doctor.ts`, `_git.ts`, `_publish.ts`, `index.ts`, `README.md`, `_handoff.test.ts`, `_runner.test.ts`, `_doctor.test.ts`, `_index.test.ts`, `_integration.test.ts`), `~/.pi/agent/prompts/{execute.md,simplify.md,systematic-review.md}`, `~/.pi/agent/scripts/{lifecycle-git.mjs,lifecycle-git.test.mjs,lifecycle-prompts.test.mjs}`, and `~/.pi/agent/AGENTS.md` (not directory targets, which can hide drift) and verify every changed target matches the source edits.
- [x] Confirm `git diff --check origin/main...HEAD` exits 0 with no whitespace or conflict markers.

Verification: `env -u PI_STAGE_RUNNER_CHILD npm run test:all` passed with 455 unit tests, 4 expected skips, 153 integration tests, and passing typecheck and offline Pi smoke checks. The smoke check uses the installed Pi configuration; the source tests exercise the candidate with fixtures. The 27 explicit targets plus the two changed `_fixtures` targets previewed successfully. `chezmoi cat` matched all 29 source files. `git diff --check origin/main...HEAD` passed. No targets were applied, and no remote writes occurred. Independent verification, live readiness, and live ARP capture and settlement remain pending.

Simplification (google/gemini-4-neon): Removed the duplicate `VALID_STAGES` set in `_handoff.ts` by checking `Object.hasOwn(parametersByStage, stage)` directly, and moved the seven misplaced helper-script assertions in `lifecycle-prompts.test.mjs` back into `prompts wire deterministic helper scripts for each automated operation`. Re-ran `env -u PI_STAGE_RUNNER_CHILD npm test` (455 pass, 4 skipped), `npm run typecheck`, and `env -u PI_STAGE_RUNNER_CHILD npm run test:integration` (153 pass).

Note: Keep temporary `dot_pi/agent/node_modules` installed until independent `/verify` completes, then remove it before final closeout.

## Learning candidates
- 2026-12-01: Managed execute sessions set `PI_STAGE_RUNNER_CHILD`, which suppresses normal extension hooks also exercised by the unit suite. Unset it for the test command, not in the fixtures — evidence: `npm test` failed in verify guard, session-tags, and user-context hook tests; `env -u PI_STAGE_RUNNER_CHILD npm test` passed.

- 2026-12-01: Node loads stage-runner fixtures and tests in strip-only mode. Use an explicit field and constructor assignment for an error that carries detail; a TypeScript constructor parameter property fails before the tests load — evidence: `node --test` rejected `ArpOperatorError` with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`.

- 2026-12-02: Use the specific subprocess call signature for an injected `spawnRebase` in `_startup.ts`. `typeof spawn` imposes overloads that require non-null streams even though `git rebase` runs with `stdio: "ignore"` — evidence: `npm run typecheck` rejected the fixture's `ChildProcess` until the seam described the single call shape.

## Post-publication validation
- **Live `/stage-runner-doctor` and startup confirmation check:** After independent `/verify`, apply only the reviewed target files with `chezmoi --source "$PWD" apply`, restart Pi in a local Rex pane on a feature branch, run `/stage-runner-doctor`, and confirm all checks pass (including `ARP auth` in work profile on a `ddoghq/*` repo). Owner: `@maruina`. Trigger: after `/verify` passes and before first live `/stage-runner` publication run. Check the startup confirmation against the approved target and decline it. Expected evidence: `Stage runner doctor: ready` and confirmation wording for the approved target. Gates: live `/stage-runner` use.
- **Live ARP review capture and settlement:** After the readiness gate passes and the operator separately authorizes a test PR on an ARP-eligible repository, publish the independently verified test candidate. Confirm that ARP captures the review for that SHA. For an approved finding fix, confirm that ARP records the finding as addressed with the fix SHA only after GitHub confirms the published verified head. Owner: `@maruina`. Expected evidence: the test PR, reviewed SHA, finding ID, and stored settlement with the fix SHA. Gates: rollout beyond the authorized test PR. This check does not replace pre-publication fixture tests or independent verification.
