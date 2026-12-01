# Stage Runner Checkpoint Resume Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resume a stopped `/stage-runner` run at the next incomplete slice without repeating accepted work or reducing verification scope.
**Smallest user-feedback slice:** Resume an existing run by ID from its accepted execute checkpoint and complete the normal verify-and-publish flow.
**Out of Scope:** Resuming a live run, recovering from inside a slice, resuming simplify, verify, publication, or ARP, automatically choosing a run, and rebasing during resume.
**Architecture:** The Pi extension accepts a run ID and obtains the resume context from the private lifecycle bundle. The supervisor rechecks that context under its existing worktree lock and continues the normal stage loop with the original verification baseline and writer set. The Pi extension records the copy-paste command in the invoking session transcript.
**Tech Stack:** Pi extension API, TypeScript with Node.js, Git, and the existing Pi and GitHub subprocess fixtures.

## Skills loaded and used
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | prompt-required | Planning entry point | Selected workflow and domain guidance. |
| `codebase-research` | skill-loader | Existing supervisor and publication boundaries | Traced `run.json`, `startup.json`, `accepted.json`, the worktree lock, and publication. |
| `cli-best-practices` | skill-loader | Command input and errors | Chose one explicit run ID and actionable errors rather than implicit selection. |
| `feature-worktree` | skill-loader | Keep the base checkout on `main` | Created the feature worktree from the updated `origin/main`. |
| `chezmoi` | skill-loader | Managed Pi extension and docs | Kept writes in the source worktree and identified target-file checks. |
| `write` | skill-loader | Plan and operator messages | Used exact commands and distinguished a checkpoint from a complete run. |
| `learning-lookup` | prompt-required | Advisory planning input | Searched for stage runner, checkpoint, startup rebase, and writer model; no sections matched. |
| `obsidian-cli` | agent-selected | Read the advisory store | Used a read-only query with the local section filter. |

### Execution
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | prompt-required | Execute a committed slice | Selected the skills for the Pi command, tests, and plan ledger. |
| `codebase-research` | skill-loader | Understand the supervisor and publisher | Traced checkpoint writes, worktree lock ownership, startup rebases, and final publication. |
| `cli-best-practices` | skill-loader | Add a Pi slash command | Required one run ID, rejected paths before model selection, and disclosed the publication target before execution. |
| `chezmoi` | skill-loader | Change a managed extension | Edited only the source worktree; did not apply rendered targets. |
| `write` | skill-loader | Write operator messages and the ledger | Used exact commands and named the condition that prevents resume. |
| `diataxis` | skill-loader | Document checkpoint recovery | Added a recovery procedure based on the latest stop message. |
| `learning-candidates` | prompt-required | Capture a test environment assumption | Recorded why full-suite runs from a stage-runner child need a parent test environment. |

## Implementation Contract
### Components affected
| Component | Files | Responsibility | Verification |
|---|---|---|---|
| Pi command and display | `dot_pi/agent/exact_extensions/stage-runner/index.ts` | Register `/stage-runner-resume <run-id>`, show confirmation, and leave copy-paste commands in the invoking session. | Extension tests capture command registration and transcript output. |
| Lifecycle supervisor and bundle reader | `dot_pi/agent/exact_extensions/stage-runner/_runner.ts` and a private helper in the same directory if needed | Validate a previous checkpoint and seed the existing execute loop with the correct baseline and writers. | Real Git, fixture Pi, and fixture GitHub tests. |
| Lifecycle documentation | `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, `AGENTS.md` | Document invocation, evidence, safety limits, and recovery. | Review against command tests. |

### Key decisions and constraints
- Accept exactly one generated `run-<timestamp>-<uuid>` ID relative to the configured private run root. The command runs from the original worktree. Check path and file type, ownership, permissions, sizes, and data shape before using the bundle. Do not traverse symlinks or accept an arbitrary path. Inspect only bounded evidence. Reuse the existing private-file and Git mechanisms where possible.
- Support run bundles written before this feature. The interrupted run already has `run.json`, `execute-1/accepted.json`, a later canceled `execute-2`, and `completed`. For older runs that rebased at startup, `run.json.base` is the pre-rebase value; derive the effective baseline from `startup.json` only when its validated `fits` verdict agrees with the rebased commit and plan blob. Fail closed if the evidence cannot establish the effective baseline. Do not infer acceptance from `handoff.json` or from checkboxes alone.
- Accept only an inactive run with an accepted execute checkpoint that ends a slice, more execute work remaining, and no evidence that simplify or a later phase started. Order `execute-<n>` directories numerically and use the latest accepted execute record, not the newest attempt directory. Validate the original plan path, feature branch, canonical worktree, and commit ancestry. Check that `HEAD` is exactly the accepted commit and that its committed plan shows a clean slice boundary with no checked or non-blank checkboxes (`- [^ ] `) or `**In progress**` marker in the active or later slices; allow completed-slice `**Execution writer**` ledger lines. Recheck the clean worktree, exact commit, and publication identity after confirmation under the lock. A changed or dirty worktree needs manual inspection; do not reset it.
- Keep the accepted commit unchanged even if `main` has advanced. The user confirmed this policy. No startup rebase or force-push on resume. Inspect the current destination and require fresh confirmation of the repository, SSH/GitHub identity, feature branch, base, and PR target. Reject a remote feature ref that is not an ancestor of the candidate. Reuse the normal verification and publication checks; the remote may move after confirmation.
- Keep `/stage-runner` preflight unchanged for new plans. Resume seeds execution from the committed checkpoint plan but keeps the effective original feature baseline and original requirements blob for verification. Carry all accepted writer IDs forward; `index.ts` excludes those IDs from the `verify` model picker, and `_runner.ts` enforces under the lock that the verifier is distinct from prior writers and the selected implementation and simplification models. Resume must not accept any checkpoint or publish based on an old verification result. Repeated resume must retain original scope and provenance.
- Use a new private attempt bundle for resumed work; keep old evidence unchanged. Report the active run ID at startup, and persist an actionable resume command immediately when an eligible checkpoint is accepted. If a resumed run stops before its first new checkpoint, point back to the usable source checkpoint only when the stop-time safety check confirms it is still safe (clean worktree at the source checkpoint `HEAD` and no retained lock). On later interruption, print an eligible command or a specific reason it is not safe. A completed run does not advertise resume.

### Validation and rollout
The existing subprocess suite proves selection of the next slice, full-feature baseline and writer provenance, consent, and the absence of Git mutations on a refusal. Use the real Git worktree and the Pi/GitHub fixtures, not a live publication test against the user's active feature; this fixture-only pre-publication validation limit is accepted without blocking delivery. Test the transcript against the existing Pi display seam, including interruption and reload ordering. After independent review and all local checks pass, apply only the changed targets through chezmoi. Do not reload the interrupted session on the user's behalf. Normal source rollback is a revert followed by a targeted apply; it does not change any worktree or old bundle.

## Post-publication validation
- **Owner:** Matteo Ruina. **Trigger:** After independent `/verify` passes, the PR is merged or local apply is approved, and the reviewed targets are applied and Pi is restarted. **Expected evidence:** Targeted `chezmoi --source <worktree> diff` and `apply` update only the reviewed targets. Pi discovers `/stage-runner-resume` and rejects an invalid run ID before model selection. For the confirmation check, Matteo may invoke `/stage-runner-resume <run-id>` from the original feature worktree of an eligible checkpoint, check the displayed publication target and wording, and decline. **Gate:** Do not approve a live resume until command discovery and confirmation wording pass. The decline-only check is the sole exception to the restriction on invoking live resume before this gate passes.

## Acceptance criteria
### Requirement: Resume the accepted slice checkpoint
- GIVEN an interrupted run with slice 1 accepted, an unaccepted slice 2 attempt, a clean worktree at the checkpoint, and `main` advanced, WHEN the operator invokes the explicit run ID and approves the displayed target, THEN the runner SHALL start slice 2 without changing the accepted commit or forcing a remote update. The final verifier SHALL receive the original baseline and all writer IDs.
- GIVEN a legacy bundle with a valid startup rebase, WHEN the operator resumes, THEN the final verifier SHALL use the effective rebased verification baseline, not the pre-rebase value saved in `run.json`.
- GIVEN malformed or missing evidence, a live or uncertain lock, a mismatched or dirty worktree, a partial slice checkpoint, a conflicting verifier, a diverged destination feature ref, or a decline, WHEN the operator tries to resume, THEN the runner SHALL explain the blocker and SHALL NOT start a writer or mutate GitHub.

### Requirement: Make the run ID discoverable without inspecting files
- GIVEN `/stage-runner` starts a run and accepts an eligible checkpoint, WHEN the operator views the invoking session or its reloaded transcript, THEN Pi SHALL show the ID and the runnable line `To resume: /stage-runner-resume <run-id>`.
- GIVEN the run stops without a safe checkpoint or completes, WHEN Pi reports the outcome, THEN Pi SHALL NOT advertise an unusable command as a stop action. On failure or cancellation it SHALL identify the blocker when resume is not safe.

## Tasks
### Slice 1: Resume an interrupted run by ID
### Task 1: Resume from a validated execute checkpoint
**Delivers:** `/stage-runner-resume <run-id>` resumes the clean accepted boundary and preserves whole-feature verification.
**Blocked by:** None
**Traces to:** Resume the accepted slice checkpoint
**Execution writer:** openai/gpt-6.2-sol
**Files:** `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`

- [x] Add a failing integration case that stops after accepting the first slice, advances the default branch, and resumes with the old run ID. Assert the checkpoint, stage order, GitHub consent and non-force publication, full-feature verifier arguments, and provenance for the earlier writer.
- [x] Add focused negative tests for unsafe evidence, Git and model state, and consent, including numeric `execute-<n>` ordering (e.g., `execute-2` vs `execute-10`) and rejecting progressed (`simplify-<n>`, `verify-<n>`, `published`, `startup-stop.json`), design, or ungrouped bundles. Cover a legacy bundle with startup rebase evidence and a repeated resume that preserves the first run's baseline. Use fixture variants or unit tests for independent validation predicates rather than repeating the full publication path.
- [x] Implement the command and checkpoint validation. Share the execute loop and normal handoff and publisher checks; preserve the unstarted-plan guard and existing `run.json`, lock, and retention behavior for other commands.
- [x] Run the focused stage-runner unit and subprocess tests in `dot_pi/agent`, then run `npm run typecheck`. Commit with `feat(stage-runner): resume accepted execute checkpoints`.

The first integration test failed before implementation because `_runner.ts` did not export `runResume`. The fixture now confirms that the resumed verifier receives the original baseline, requirements blob, and all writer IDs. Git trace confirms one non-force push. The legacy fixture also tests two successive resumes after a startup rebase.

The unit tests passed (50). The subprocess suite exceeded the 240-second command limit after 136 passes. A filtered run passed the eight remaining cases, including both resume cases. `npm run typecheck` and `git diff --check` passed. The live decline-only validation remains pending.

### Slice 2: Show the resume command at startup, checkpoint, and stop
### Task 2: Report the run ID and the supported recovery action
**Delivers:** Pi shows the active ID and retains the exact resume command across reloads.
**Blocked by:** Task 1
**Traces to:** Make the run ID discoverable without inspecting files
**Execution writer:** openai/gpt-6.2-sol
**Files:** `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_runner.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/_integration.test.ts`

- [x] Add failing tests for the active run ID, durable checkpoint entry before cancel or reload, stop message with an eligible resume command, and stop message without a command when resume is unsafe.
- [x] Pass structured run and checkpoint state to the display; do not parse printed prose as lifecycle control. Make eligibility and stop messages agree with the command's safety checks.
- [x] Run the focused display and stage-runner subprocess tests. Commit with `feat(stage-runner): print the checkpoint resume command`.

The reopened-session test failed before implementation because the transcript did not contain the run ID. The tests use Pi's `SessionManager` to reopen a saved session before the final progress entry. The 43 focused unit tests, the complete and resume subprocess cases, and typecheck passed. The first subprocess pass matched `clean` instead of the existing `Worktree is dirty` refusal. The rerun passed after the assertion named the actual blocker.

### Task 3: Document how to resume and how to handle a refusal
**Delivers:** Operator and future-agent instructions for resume and manual fallback.
**Blocked by:** Task 2
**Traces to:** Goal and both requirements
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`, `AGENTS.md`

- [x] Document where the run ID appears, how to run the command from the original worktree, why an advanced `main` does not trigger a rebase, and when to inspect the old bundle instead of retrying. Update `dot_pi/agent/AGENTS.md` so global lifecycle guidance mentions `/stage-runner-resume <run-id>` for eligible interrupted execute checkpoints instead of directing all started plans to manual `/execute`. Keep lifecycle implementation policy in its owning component and add only durable invocation and testing guidance to repo-root `AGENTS.md` where it helps.
- [x] Check whether prompt contract tests need an update. Update them if an existing lifecycle prompt changes; otherwise keep prompts unchanged. Check the rendered documentation target through chezmoi. Commit documentation with `docs(stage-runner): explain checkpoint resume`.

No lifecycle prompt changed, so the existing prompt contract tests did not need an update. A targeted `chezmoi diff` showed the resume guide and global agent guidance in the expected targets. The root `AGENTS.md` is repository-only.

### Task 4: Final verification
**Delivers:** Full local evidence before separate independent verification and publication.
**Blocked by:** Task 3
**Traces to:** Both requirements and rollout
**Files:** `dot_pi/agent/exact_scripts/test-runner.mjs`, `dot_pi/agent/exact_extensions/stage-runner/README.md`

- [x] In `dot_pi/agent`, run `npm ci --ignore-scripts` and `npm run test:all`; expect passing unit, integration, type, and smoke checks. Run `git diff --check` and compare a targeted `chezmoi --source <worktree> diff` with the reviewed source files.
- [x] Review the fixture result against both acceptance requirements. Record any untested external behavior and leave the live interrupted worktree and old run bundle untouched. Hand off the clean candidate for independent feature-wide verification.

`npm ci --ignore-scripts` succeeded. The first `npm run test:all` reported five fast-test failures because the execution session exported `PI_STAGE_RUNNER_CHILD=1`. `env -u PI_STAGE_RUNNER_CHILD npm run test:all` used the parent session behavior those tests expect and passed: 432 fast tests (four skipped), 150 subprocess tests, typecheck, and the offline Pi smoke test. The targeted chezmoi diff listed only the six expected home targets, and each rendered file matched its reviewed source. `git diff --check` passed.

The real-Git fixtures checked checkpoint selection, original verification scope, and non-force publication through the fixture remote. The display tests checked startup, the checkpoint entry before the next slice, reopening the invoking transcript, source fallback, refusal after worktree changes, and no stop action on completion. No live resume, apply, or GitHub publication was attempted. Independent verification and the live decline-only validation remain pending.

## Learning candidates
- 2026-12-01: A full-suite run from a stage-runner child inherits `PI_STAGE_RUNNER_CHILD=1`, which suppresses behavior that the parent-session tests exercise. Unset it for the test process only. — evidence: The fast tests reported five failures with the inherited variable and zero failures with `env -u PI_STAGE_RUNNER_CHILD npm run test:all`.
