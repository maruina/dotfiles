# Stage Runner v2 Design
Status: Approved

## Problem
`stage-runner` grew to ~5,200 LOC across 16 files by combining four workflows (`/stage-runner`, `/stage-runner-resume`, `/stage-runner-design`, `/arp-review`), a 637-line nested-closure orchestrator (`supervise()`), and 12+ overlapping JSON/text state files that required 125 lines of cross-reconciliation in `readCheckpoint()`.

## Goals
- Enable safe, autonomous execution from a committed `plan.md` to an independently verified, published PR (including work-profile ARP review/fix/settle for `ddoghq/*` and `ddoghq-sandbox/*`).
- Split `/arp-review` into its own standalone extension sharing the same Git, GitHub, ARP, Pi-child, and UI primitives.
- Drop `/stage-runner-design` for now.
- Replace scattered JSON state/handoff/lock/event files with a single-writer `node:sqlite` database and stdout tool-result handoffs.
- Keep all real safety invariants: clean worktree checks, pinned base and plan-blob immutability, independent verifier model provenance, explicit confirmation before remote writes, exact-SHA push and PR head verification, worktree locking, and bounded retries/deadlines.
- Drop local-adversary file-locking theater (`O_NOFOLLOW`/`nlink`/`uid` checks on internal files, multi-file cross-reconciliation, `data:text/javascript` `--import` env hacks, and dual PR-drafting fallback parsers).

## Non-goals
- Backward compatibility or migration from old `~/.pi/agent/lifecycle-runs` JSON bundles.
- Interactive design-to-plan automation (`/stage-runner-design`).

## Architecture
### Shared primitives (`dot_pi/agent/exact_extensions/_shared/`)
Reused by both `stage-runner` and `arp-review` with zero duplication:
- `git.ts`: Single async Git client (`createGit(cwd, env)`) covering `head`, `branch`, `topLevel`, `isClean`, `assertCleanBranch`, `isAncestor`, `mergeBase`, `show`, `revParse`, `diffCheck`, `originDefaultBranch`, `isDefaultBranch`, `catFileType`, `diff`, `lsRemote`.
- `handoff.ts`: Pi child extension registering `submit_stage_handoff` with strict TypeBox schemas per stage (`execute`, `simplify`, `verify`, `startup-check`, `pr-draft`, `arp-fix`). Validates payload (<= 64 KiB) and returns `{ content, details: { stage, payload } }` — no file writes.
- `pi-child.ts`: Generic `runChild(spec: ChildSpec)` spawner for `pi --mode json`. Streams NDJSON from stdout, captures the last successful `submit_stage_handoff` result from `tool_execution_end.result.details`, tracks `sessionId`, `turns`, `skills`, and `lastText`, enforces idle/wall timeouts, and exposes `stageChildExtensions()`, `workExtensions()`, and `readSessionModels()`.
- `publish.ts`: `createPublisher(cwd, profilePath, env, signal)` built on `_shared/github.ts`. Handles SSH/API login verification, branch protection checks, `pinBase`, `pushStartup` (`--force-with-lease`), and `publish` (non-force push, optional draft PR creation, remote + PR head verification).
- `arp.ts`: Direct ARP MCP client (`createDirectArpCaller`, `fetchDdtoolToken`) plus `reviewPublished`, `anchorFinding`, `acceptFixes`, `runArpFixIteration`, `ArpOperatorError`, `fixPrompt`, and `arpReviewFixPrompt`.
- `stage-ui.ts`: Shared `EngineEvent` union, `phaseDisplay`, `rexActivity` (OSC 7501), `selectModel`, `parseModelSpec`, `trackPublishedPr` (typed `published` event — no string scraping), and `sanitizeControlChars`.

### Autonomous plan runner (`dot_pi/agent/exact_extensions/stage-runner/`)
- `store.ts`: Single-writer `node:sqlite` (`DatabaseSync`) database at `~/.pi/agent/stage-runner.db` (mode `0600`, WAL mode, `busy_timeout = 5000`, `foreign_keys = ON`, `user_version = 1`).
  - Tables: `locks`, `runs`, `attempts`, `verdicts`, `events`.
  - Atomic transactions for lock acquisition/release, stage acceptance (`attempts` + `runs` + `events`), verdict recording, and retention pruning (`DELETE` with `ON DELETE CASCADE`).
  - Pi session `.jsonl` files remain on disk under `~/.pi/agent/stage-runner/runs/<run-id>/<attempt>/sessions/` so `pi --session <file>` still works directly.
- `plan.ts`: Markdown plan parser (`unfencedLines`, `unchecked`, `completedTasks`, `activeSlice`, `sliceTaskProgress`, `preflight`, `sliceBoundary`).
- `recovery.ts`: Rex interactive recovery pane launcher (`openRecoveryPane`), watching `rex events` for working status and waiting cleanly on `rex wait`.
- `draft.ts`: PR title/body drafting child via `runChild` + `submit_stage_handoff` (`pr-draft` stage only, no text-JSON fallback).
- `startup.ts`: Startup rebase onto pinned base, `startup-check` child, and optional `--force-with-lease` push with safe abort/restore.
- `engine.ts`: Linear state-machine loop (`runPlan`, `resumePlan`, `inspectResume`) delegating to focused stage functions (`runExecuteSlice`, `runSimplify`, `runVerify`, `runPublishAndArp`, `runRecovery`).
- `doctor.ts`: Readiness check (`/stage-runner-doctor`) using `_shared/git.ts`, `_shared/publish.ts`, `_shared/arp.ts`, and `store.ts`.
- `index.ts`: Thin Pi extension registering `/stage-runner`, `/stage-runner-resume`, `/stage-runner-cancel`, `/stage-runner-doctor`.

### Standalone ARP review (`dot_pi/agent/exact_extensions/arp-review/`)
- `runner.ts`: `parseArpReviewArgs`, `resolvePrWorktree`, `runArpReview` reusing `_shared/arp.ts`, `_shared/publish.ts`, `_shared/pi-child.ts`, `_shared/git.ts`, and a lightweight per-worktree lock via `stage-runner/store.ts` or simple SQLite lock table.
- `index.ts`: Thin Pi extension registering `/arp-review` and `/arp-review-cancel`, reusing `_shared/stage-ui.ts`.

## Verification plan
1. Focused unit tests for `store.ts`, `handoff.ts`, `plan.ts`, `pi-child.ts`, `arp.ts`, `doctor.ts`, `engine.ts`, `arp-review/runner.ts`, and `index.ts`.
2. Updated prompt contract tests (`lifecycle-prompts.test.mjs`) reflecting removal of `/stage-runner-design`.
3. Full validation suite in `dot_pi/agent/`: `npm test`, `npm run typecheck`, `npm run test:integration`, `npm run test:smoke`.
4. Targeted `chezmoi --source "$PWD" diff` and `chezmoi --source "$PWD" apply` after verification.
