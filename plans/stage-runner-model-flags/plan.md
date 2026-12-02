# Stage Runner Model Flag CLI Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add explicit `--execute`, `--simplify`, and `--verify` `<provider/model:thinking>` flags to `/stage-runner` and `/stage-runner-resume` so operators and orchestrator agents can select models without navigating six interactive TUI menus while preserving the publication confirmation gate.
**Smallest user-feedback slice:** Parse and validate `--execute`, `--simplify`, and `--verify` flags in `index.ts`, resolve them against `ctx.scopedModels` and supported thinking levels (falling back to interactive `ctx.ui.select()` only for omitted stages), and document the flags in `README.md` and `AGENTS.md`.
**Out of Scope:** Bypassing the publication confirmation dialog (`Start stage runner and publish?` / `Resume stage runner and publish?`). Adding flags to `/stage-runner-design` or `/arp-review` (deferred to a follow-up if needed). Replacing `run.json`/`accepted.json` with `state.json` or adding structured event files (handled in separate subsequent PRs).
**Architecture:** Add a pure argument parser (`parsePlanCommandArgs`) and model-spec resolver (`resolveStageChoice`) in `dot_pi/agent/exact_extensions/stage-runner/index.ts`. `handlePlanCommand` and `handleResumeCommand` parse arguments before calling `runPlanCommand`, which resolves supplied stage flags against `ctx.scopedModels`, verifier independence exclusions, and `getSupportedThinkingLevels()`, falling back to `selectModel()` when a stage flag is absent.
**Tech Stack:** TypeScript (Node.js ESM), Node `node:test`, Pi Coding Agent extension API, `@earendil-works/pi-ai` (`getSupportedThinkingLevels`), chezmoi.

---

## Skills loaded and used
| Skill | Source | Why loaded | How used |
|---|---|---|---|
| `skill-loader` | `prompt-required` | Required before planning | Selected matching skills and structured provenance |
| `chezmoi` | `skill-loader` | Affected files live under `dot_pi/agent/` in the chezmoi source tree | Applied chezmoi source layout and explicit-target `chezmoi diff` validation |
| `feature-worktree` | `prompt-required` | Required before writing `plan.md` | Created `maruina/stage-runner-model-flags` from `origin/main` via Worktrunk |
| `write` | `skill-loader` | Drafting durable Markdown plan | Applied direct, concrete prose and exact symbol/file naming |

## Implementation Contract
### Components Affected
| Component | Files | Responsibility | Verification |
|---|---|---|---|
| Command argument parser & resolver | `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts` | Parse `<target>` plus optional `--execute`, `--simplify`, `--verify` (`<model-id>:<thinking>`) flags (with `--flag value` and `--flag=value`, quoted paths with spaces); resolve supplied specs against `ctx.scopedModels`, exclusions, and `getSupportedThinkingLevels()` | `npm test` (`_index.test.ts`), `npm run typecheck` |
| Documentation & guidance | `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md` | Document optional `--execute`, `--simplify`, and `--verify` flags for `/stage-runner` and `/stage-runner-resume` | `npm test` (`lifecycle-prompts.test.mjs`) + explicit `chezmoi diff` |

### Key Decisions
- **Split model spec on the last `:`:** Model IDs can contain `/` (e.g. `openai/gpt-6.2-sol`, matched via `qualifiedId(m.provider, m.id)`), while thinking levels (`low`, `medium`, `high`, `xhigh`, `max`) contain no colons. Splitting on the last `:` cleanly separates `<qualified-model-id>` from `<thinking>`.
- **Keep publication confirmation interactive:** Explicit model flags skip only the six `ctx.ui.select()` menus; `Start stage runner and publish?` and `Resume stage runner and publish?` remain required so no remote push or PR creation occurs without confirmation.
- **Fail fast before Rex or UI pickers:** Unknown flags, duplicate flags, missing values, extra positionals, or syntactically invalid specs (`missing :` or blank model/thinking) fail with a usage error before calling `checkRex` or opening any `ctx.ui.select()`.

### Implementation Constraints
- Edit only chezmoi source files under `dot_pi/agent/`.
- Keep `index.ts` free of circular imports (must pass the existing static cycle-detection test in `_runner.test.ts`).
- Run `npm ci --ignore-scripts` in `dot_pi/agent/` before running tests; keep `dot_pi/agent/node_modules` until independent `/verify` completes.

### Security and Observability Requirements
- Verifier independence enforcement (`excluded = [...writers, executeId, simplifyId]`) must apply identically to flag-supplied `--verify` models and interactively selected models.
- Control characters in invalid argument errors remain neutralized by existing `ctx.ui.notify` / `runExclusive` sanitization.

### Failure Modes to Handle
- **Invalid flag syntax (unknown flag, duplicate flag, missing value, extra positional, missing `:`, blank model or thinking):** Notify usage error and return immediately without starting a run or calling `checkRex`.
- **Unscoped model, unsupported thinking level, or dependent `--verify` model:** Throw a clear error inside `runPlanCommand` naming the stage and invalid model/thinking without falling back to `ctx.ui.select()`.
- **Quoted plan path with spaces (e.g. `"/tmp/my plan/plan.md" --execute ...`):** Tokenize quoted arguments cleanly without splitting on spaces inside quotes.

### Rollout and Rollback
- **Owner:** `@maruina`
- **Rollout:** Run `npm run test:all`, verify explicit `chezmoi diff`, apply targets, restart Pi, run `/stage-runner-doctor`.
- **Rollback:** Revert the PR commit on `main`, reapply `index.ts`, `_index.test.ts`, `README.md`, and `AGENTS.md`, and restart Pi.

### Test Strategy
- **Unit & contract seam (`npm test`):** `_index.test.ts` covers `parsePlanCommandArgs()` (positional + flags in any order, `--flag=value`, quoted paths with spaces, duplicate/unknown/missing-value/extra-positional errors) and `resolveStageChoice()` / command handler integration (resolves all 3 flags with 0 `ctx.ui.select()` calls, falls back to `select()` for omitted flags, rejects unscoped model, rejects unsupported thinking level, rejects `--verify` matching `--execute`, `--simplify`, or resume `writers`).
- **Typecheck & integration (`npm run typecheck`, `npm run test:integration`, `npm run test:all`):** Verify zero cycles, zero type errors, and unchanged integration behavior.

### Validation Limits
- Unit tests mock `ctx.scopedModels` and `ctx.ui.select()` rather than launching a live Pi TUI (accepted limit; live flag invocation is verified on the next `/stage-runner` run under `## Post-publication validation`).

## Acceptance Criteria
### Requirement: Explicit model/thinking flags for `/stage-runner` and `/stage-runner-resume`
The system SHALL accept optional `--execute`, `--simplify`, and `--verify` flags with `<qualified-model-id>:<thinking>` values on `/stage-runner` and `/stage-runner-resume`, skipping interactive `ctx.ui.select()` for any supplied stage while preserving verifier independence and publication confirmation.

#### Scenario: All three flags skip all interactive model and thinking pickers
- GIVEN an idle interactive parent session with scoped models `openai/gpt-6.2-sol`, `google/gemini-4-neon`, and `anthropic/claude-opus-5-5`
- WHEN `/stage-runner plans/demo/plan.md --execute openai/gpt-6.2-sol:medium --simplify google/gemini-4-neon:medium --verify anthropic/claude-opus-5-5:medium` is parsed and resolved
- THEN `ctx.ui.select()` is not called, the resolved `models` match all three choices, and `Start stage runner and publish?` confirmation is still required

#### Scenario: Partial flags mix flag resolution with interactive fallback
- GIVEN only `--execute openai/gpt-6.2-sol:medium` is supplied
- WHEN `runPlanCommand` resolves stage models
- THEN `execute` uses the flag without calling `ctx.ui.select()`, while `simplify` and `verify` prompt via `ctx.ui.select()`

#### Scenario: Dependent `--verify` model or unsupported thinking level is rejected
- GIVEN `--verify` matches `--execute`, `--simplify`, or a resume checkpoint's recorded `writers`, or specifies a thinking level not returned by `getSupportedThinkingLevels(model)`
- WHEN `resolveStageChoice()` validates the flag
- THEN it throws a clear error without calling `ctx.ui.select()` or starting stages

#### Scenario: Negative — malformed flags fail before Rex or UI pickers
- GIVEN `/stage-runner plans/demo/plan.md --unknown foo`, duplicate `--execute`, missing flag value, missing `:`, or an extra positional argument
- WHEN `handlePlanCommand` or `handleResumeCommand` runs
- THEN it notifies a usage error and returns without calling `checkRex` or `ctx.ui.select()`

## Execution Plan
### Task 1: Add `parsePlanCommandArgs()` and `resolveStageChoice()` in `index.ts` and wire `/stage-runner` and `/stage-runner-resume`
**Delivers:** Exported `parsePlanCommandArgs()` and `resolveStageChoice()` in `index.ts`, wired into `handlePlanCommand`, `handleResumeCommand`, and `runPlanCommand`, with full unit coverage in `_index.test.ts`.
**Blocked by:** None
**Traces to:** Requirement: Explicit model/thinking flags for `/stage-runner` and `/stage-runner-resume`
**Files:** `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`

- [ ] Install dependencies in `dot_pi/agent/` with `npm ci --ignore-scripts` if `dot_pi/agent/node_modules` is absent.
- [ ] Add failing unit tests in `_index.test.ts` covering: `parsePlanCommandArgs()` (quoted paths with spaces, flags before/after target, `--flag=value`, unknown/duplicate/missing-value/extra-positional/missing-colon rejections), `resolveStageChoice()` (valid scoped model + supported thinking, unscoped model error, unsupported thinking error, excluded verifier error), and command handler tests verifying invalid flags notify an error before `ctx.ui.select()` and valid `/stage-runner-resume` flags still reject invalid run IDs before model selection.
- [ ] Implement `parsePlanCommandArgs(arg, usage)` (with quote-aware tokenization) and `resolveStageChoice(ctx, stage, spec, excluded)` in `index.ts`.
- [ ] Update `runPlanCommand`, `handlePlanCommand`, and `handleResumeCommand` in `index.ts` to accept parsed stage overrides, resolving supplied specs via `resolveStageChoice()` and falling back to `selectModel()` only for omitted stages while keeping `confirm()` unchanged.
- [ ] Run `cd dot_pi/agent && npm test && npm run test:integration && npm run typecheck`; expect all tests and typecheck to pass.
- [ ] Commit with `feat(stage-runner): support --execute, --simplify, and --verify flags`.

### Task 2: Document CLI flags in `README.md` and `AGENTS.md`
**Delivers:** Accurate documentation of optional `--execute`, `--simplify`, and `--verify` flags for `/stage-runner` and `/stage-runner-resume`.
**Blocked by:** Task 1
**Traces to:** Requirement: Explicit model/thinking flags for `/stage-runner` and `/stage-runner-resume`
**Files:** `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`

- [ ] Update `dot_pi/agent/exact_extensions/stage-runner/README.md` (`Start or cancel a run` and `Resume an interrupted execute run`) and `dot_pi/agent/AGENTS.md` (`Lifecycle`) to document optional `--execute`, `--simplify`, and `--verify` `<provider/model:thinking>` flags and note that publication confirmation still applies. A failing unit test is not practical for prose documentation; validation uses `lifecycle-prompts.test.mjs` and explicit `chezmoi diff`.
- [ ] Run `cd dot_pi/agent && npm test` and `chezmoi --source "$(git rev-parse --show-toplevel)" diff ~/.pi/agent/extensions/stage-runner/README.md ~/.pi/agent/AGENTS.md`; expect clean prompt tests and only intended diff lines.
- [ ] Commit with `docs(stage-runner): document model selection CLI flags`.

### Task 3: Final verification
**Delivers:** Full pre-publication verification evidence across unit, integration, typecheck, smoke, and explicit chezmoi diff checks.
**Blocked by:** Tasks 1-2
**Traces to:** All acceptance criteria
**Files:** `dot_pi/agent/exact_extensions/stage-runner/index.ts`, `dot_pi/agent/exact_extensions/stage-runner/_index.test.ts`, `dot_pi/agent/exact_extensions/stage-runner/README.md`, `dot_pi/agent/AGENTS.md`

- [ ] Run `cd dot_pi/agent && npm run test:all`; expect unit, integration, typecheck, and smoke suites to pass with 0 failures.
- [ ] Run `chezmoi --source "$(git rev-parse --show-toplevel)" diff ~/.pi/agent/extensions/stage-runner/index.ts ~/.pi/agent/extensions/stage-runner/_index.test.ts ~/.pi/agent/extensions/stage-runner/README.md ~/.pi/agent/AGENTS.md` and verify every changed target matches the source edits.
- [ ] Confirm `git diff --check origin/main...HEAD` exits 0 with no whitespace or conflict markers.

Note: Keep temporary `dot_pi/agent/node_modules` installed until independent `/verify` completes, then remove it before final closeout.

## Post-publication validation
- **Live flag-driven `/stage-runner` invocation:** After independent `/verify`, apply targets with `chezmoi --source "$PWD" apply`, restart Pi in Rex, and invoke `/stage-runner <next-plan.md> --execute openai/gpt-6.2-sol:medium --simplify google/gemini-4-neon:medium --verify anthropic/claude-opus-5-5:medium`. Owner: `@maruina`. Trigger: after `/verify` passes and targets are applied. Expected evidence: runner skips all six `ctx.ui.select()` pickers and proceeds directly to `Start stage runner and publish?`. Gates: autonomous orchestration of subsequent plans.
