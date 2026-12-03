# Plan Review Extension Implementation Plan

> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a standalone `/plan-review` Pi extension that runs an independent headless `/systematic-review` on a committed `plan.md` and routes Critical and High findings back into the active planning session.
**Out of Scope:** Multi-round automatic re-review loops, Rex split orchestration for `/plan`, SQLite run persistence or resume, and changes to `stage-runner/` execution stages.
**Skills loaded and used:** skill-loader, resolve-worktree, learning-lookup, chezmoi, feature-worktree, write

## Context and Decisions
- **Advisory learnings (`Datadog/Learnings.md`):** Checked via `learning-lookup` (`stage-runner`, `systematic-review`, `brainstorm`, `plan`); none of the 6 returned sections apply to Pi lifecycle extensions.
- **Standalone extension over `stage-runner/` expansion:** Matches `stage-runner/README.md` rule 5 ("Keep workflows separated") and mirrors `arp-review/`. Reuses `_shared/{handoff,pi-child,git,stage-ui,model}.ts` without adding SQLite tables or worktree locks because `/plan-review` is read-only and single-pass.
- **Active-session follow-up over Rex split orchestration:** Rejected wrapping interactive `/plan` in a Rex pane (`/stage-runner-plan`), which would re-introduce Rex split lifecycle handling and require exiting Pi to trigger review. Running `/plan-review` from the active planning session removes the manual pane/copy/model-switch friction and uses `pi.sendMessage(..., { triggerTurn: true })` so the original planning model reads structured findings with full conversation context.
- **No silent intent rewrites:** Reviewer findings classify each issue as `factual-or-structural` or `architectural-or-scope`. When Critical or High findings exist, the injected turn instructs the active session to apply and commit unambiguous factual/structural fixes to `plan.md` directly and to escalate architectural, scope, or product decisions to the user before editing those sections.

## Affected Components
- `dot_pi/agent/exact_extensions/_shared/handoff.ts` and `handoff.test.ts` (new `"plan-review"` stage schema and validator; verified all `HandoffStage` consumers are in `_shared/handoff.ts` and `_shared/pi-child.ts`).
- `dot_pi/agent/exact_extensions/_shared/pi-child.ts` (include `lsp/index.ts` in `stageChildExtensions` for `"plan-review"`).
- `dot_pi/agent/exact_extensions/_shared/stage-ui.ts` (add `"plan-review"` to `Phase`, `PHASE_PROGRESS`, and `phaseLabel`).
- `dot_pi/agent/exact_extensions/plan-review/runner.ts` and `runner.test.ts` (new).
- `dot_pi/agent/exact_extensions/plan-review/index.ts` and `index.test.ts` (new).
- `dot_pi/agent/exact_prompts/systematic-review.md` (`/plan-review` child mode that returns findings through `submit_stage_handoff`).
- `dot_pi/agent/exact_prompts/plan.md`, `dot_pi/agent/AGENTS.md`, `dot_pi/agent/exact_extensions/stage-runner/README.md`, and `dot_pi/agent/exact_scripts/lifecycle-prompts.test.mjs`.

## Observable Acceptance Criteria
- `[local]` `validateHandoffPayload` accepts a valid `"plan-review"` payload (with empty or populated `findings`) and rejects invalid `reviewedBlob`, unknown `severity` or `category`, blank required fields, or payloads over 64 KiB.
- `[local]` `parsePlanReviewArgs` accepts `""`, `<plan-path>`, `--reviewer <provider/model>:<thinking>`, `--reviewer=<spec>`, and combined forms in either order; rejects unknown flags, duplicate paths/flags, or missing flag values with a usage error.
- `[local]` `/plan-review` rejects running when `PI_STAGE_RUNNER_CHILD=1`, when another `/plan-review` is active, when `!ctx.hasUI`, when the reviewer model equals `ctx.model`, when the target worktree is dirty, or when the target file is not a tracked `plan.md` at `HEAD`.
- `[local]` `runPlanReview` runs a headless RPC child with `excludeTools: ["edit", "write"]` and `handoffStage: "plan-review"`, verifies post-run worktree cleanliness, unchanged `HEAD`, matching `reviewedBlob`, and session provenance excluding the planning model; any violation fails without injecting a follow-up turn.
- `[local]` When the reviewer returns 0 Critical and 0 High findings, `/plan-review` displays the review summary (including Medium/Low counts) and the `/stage-runner <abs-plan-path>` handoff without calling `pi.sendMessage`.
- `[local]` When the reviewer returns at least one Critical or High finding, `/plan-review` calls `pi.sendMessage(..., { triggerTurn: true })` containing the structured findings, the `plan.md` path, and explicit instructions to commit only unambiguous `factual-or-structural` fixes and escalate `architectural-or-scope` decisions to the user.
- `[local]` `lifecycle-prompts.test.mjs` fails when `systematic-review.md` does not reference `submit_stage_handoff` for the `/plan-review` child mode.
- `[local]` `/plan-review-cancel` and `session_shutdown` abort an in-flight review cleanly and clear the UI widget and Rex activity indicator.
- `[local]` `npm run test:all` passes inside `dot_pi/agent/` (including `typecheck` and `test:smoke` with zero extension issues).

## Tasks

### Task 1: Add `"plan-review"` handoff schema, child extensions, and UI phase
- [ ] Extend `dot_pi/agent/exact_extensions/_shared/handoff.ts` with `"plan-review"` in `HandoffStage`, `PlanReviewFinding` (`severity: "critical" | "high" | "medium" | "low"`, `category: "factual-or-structural" | "architectural-or-scope"`, `title`, `evidence`, `why`, `suggestedFix`), `PlanReviewHandoff` (`schemaVersion: 1`, `stage: "plan-review"`, `summary`, `reviewedBlob`, `findings`), validation in `validateHandoffPayload`, and the TypeBox schema in `parametersByStage`.
- [ ] Update `stageChildExtensions` in `dot_pi/agent/exact_extensions/_shared/pi-child.ts` to include `lsp/index.ts` when `stage === "plan-review"`.
- [ ] Add `"plan-review"` to `Phase`, `PHASE_PROGRESS`, and `phaseLabel` (`"Reviewing plan"`) in `dot_pi/agent/exact_extensions/_shared/stage-ui.ts`.
- [ ] Add unit tests in `dot_pi/agent/exact_extensions/_shared/handoff.test.ts` covering valid and invalid `"plan-review"` payloads (missing/invalid `reviewedBlob`, invalid `severity`, invalid `category`, blank fields).

### Task 2: Implement `plan-review` runner core and unit tests
- [ ] Create `dot_pi/agent/exact_extensions/plan-review/runner.ts` exporting `parsePlanReviewArgs`, `resolvePlanTarget`, `buildPlanReviewPrompt`, `buildFollowupMessage`, and `runPlanReview`.
- [ ] Implement `resolvePlanTarget` to accept an explicit path or discover `**/plans/*/plan.md` via `lifecycle-git.mjs resolve --glob` when omitted, and verify the owning worktree is clean and `plan.md` is tracked at `HEAD` with its exact Git blob SHA (`rev-parse HEAD:<relPath>`).
- [ ] Implement `runPlanReview` using `_shared/pi-child.ts` (`runChild`) with `handoffStage: "plan-review"`, `excludeTools: ["edit", "write"]`, private `0700` session directory under `~/.pi/agent/plan-review/runs/<run-id>/sessions`, and post-run checks for clean worktree, unchanged `HEAD`, `handoff.reviewedBlob === expectedBlob`, and `readSessionInfo` provenance rejecting `excludedModelId`.
- [ ] Implement `buildPlanReviewPrompt` to send `/systematic-review <plan-path>` followed by the run values only: the plan path and the expected `reviewedBlob`. The handoff contract lives in `systematic-review.md` (Task 4), not in this prompt.
- [ ] Implement `buildFollowupMessage` to format Critical and High findings (grouped or tagged with `category`, `evidence`, `why`, and `suggestedFix`) plus Medium/Low notes, instructing the active session to apply and commit unambiguous `factual-or-structural` fixes to `plan.md` directly and to escalate `architectural-or-scope` decisions to the user before editing those sections.
- [ ] Add focused tests in `dot_pi/agent/exact_extensions/plan-review/runner.test.ts` using a temporary Git repository and fake `pi` executable covering argument parsing, target validation, clean review, blocking review, dirty/mutated post-run rejection, `reviewedBlob` mismatch, provenance mismatch, missing handoff, and `AbortSignal` cancellation.

### Task 3: Implement `plan-review` Pi extension entrypoint and tests
- [ ] Create `dot_pi/agent/exact_extensions/plan-review/index.ts` registering `/plan-review` and `/plan-review-cancel`, enforcing idle interactive parent guards, resolving `--reviewer` or prompting via `selectModel` with `ctx.model` excluded, streaming progress via `phaseDisplay` + `rexActivity`, notifying clean results with `/stage-runner <abs-plan-path>`, and calling `pi.sendMessage(..., { triggerTurn: true })` when Critical or High findings exist.
- [ ] Handle multiple discovered `plan.md` candidates when `<plan-path>` is omitted by letting the user choose via `ctx.ui.select` (or failing cleanly when none exist).
- [ ] Handle `session_shutdown` and `/plan-review-cancel` to abort an active review and clear widgets and Rex activity state.
- [ ] Add focused tests in `dot_pi/agent/exact_extensions/plan-review/index.test.ts` covering model-independence rejection, clean review (no `sendMessage` call), blocking review (`sendMessage` called with `{ triggerTurn: true }`), and cancellation.

### Task 4: Update prompts, documentation, and lifecycle prompt tests
- [ ] Add a `/plan-review` child paragraph to `dot_pi/agent/exact_prompts/systematic-review.md`, matching the `/stage-runner` paragraph in `verify.md`: keep repository files read-only; call `submit_stage_handoff` with `summary`, `reviewedBlob`, and `findings` (each with `severity`, `category` set to `factual-or-structural` or `architectural-or-scope`, `title`, `evidence`, `why`, and `suggestedFix`; `[]` when none); skip `## Fix findings` and the manual `## Handoff`.
- [ ] Add `systematic-review.md` to the `stage-runner contract hooks match lifecycle prompts` test in `dot_pi/agent/exact_scripts/lifecycle-prompts.test.mjs` so that it must reference `submit_stage_handoff`. Apply that test's `resolve-worktree` skip assertion to `systematic-review.md` only if the new paragraph also skips `resolve-worktree`.
- [ ] Update `dot_pi/agent/exact_prompts/plan.md` `## Handoff` to offer `/plan-review <absolute-path-to-plan.md>` for non-trivial committed plans (keeping `/systematic-review` for manual/code/PR/design reviews).
- [ ] Update `dot_pi/agent/AGENTS.md` (`## Lifecycle`) and `dot_pi/agent/exact_extensions/stage-runner/README.md` (workflow separation and module diagram) to document `/plan-review` and `plan-review/`.
- [ ] Add an assertion in `dot_pi/agent/exact_scripts/lifecycle-prompts.test.mjs` verifying `plan.md` references `/plan-review`.

## Verification Commands
Run inside `dot_pi/agent/` (install disposable dev dependencies with `npm ci --ignore-scripts` before running and remove `dot_pi/agent/node_modules` after verification):

```bash
cd dot_pi/agent
npm test
npm run typecheck
npm run test:all
```

## Post-publication validation
- Apply the chezmoi changes (`chezmoi diff --source "$PWD"` then `chezmoi apply --source "$PWD"`) and run one live `/plan-review` smoke check on an existing `plan.md` in an interactive Pi session. Blocks: merging the PR. Owner: author. Trigger: after `/verify` passes. Expected evidence: live run completes with an independent reviewer model and either prints the clean `/stage-runner` handoff or injects findings into the active session.
