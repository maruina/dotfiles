# Stage Runner
Run a committed `plan.md` autonomously through execution, simplification, independent verification, GitHub publication, and (in the work profile for `ddoghq/*` and `ddoghq-sandbox/*`) Agentic Review Platform (ARP) review and settlement.

Standalone PR review lives in the separate `arp-review/` extension (`/arp-review`). Independent review of a committed `plan.md` lives in the separate `plan-review/` extension (`/plan-review`). When there are no Critical or High findings, `/plan-review` adds one completion entry to the transcript. The entry shows the finding counts and elapsed review time, followed by the full reviewer summary and the `/stage-runner` command on its own line.

## Commands
- `/stage-runner <plan-path> [--base <branch>] [--continue] [--execute <m>] [--simplify <m>] [--verify <m>]` — execute a committed plan, simplify once, verify independently, and publish the verified commit. You can start from `main` with an absolute path to the plan in the feature worktree.
- `/stage-runner-resume <run-id> [--execute <m>] [--simplify <m>] [--verify <m>]` — resume an interrupted run from an accepted `execute`, `simplify`, or `verify` checkpoint. Resume opens the original worktree and uses the recorded base branch and verification baseline. It does not accept `--base`.
- `/stage-runner-inspect [run-id]` — print a full diagnostic timeline of a run (latest run when omitted): status, branch, HEAD progression, every attempt's duration/turns/status, exact `pi --session '<file>'` command, handoff summary, errors, and stderr tail.
- `/stage-runner-cancel` — cancel the active run cleanly (does not undo completed remote writes).
- `/stage-runner-doctor` — check Pi version, Rex (API revision >= 18), scoped models, worktree cleanliness, SQLite lock state, commit signing, work extensions, GitHub target, and ARP auth.

Use `--base <branch>` for a stacked PR. Stage Runner pins the branch tip from the publication repository and shows the branch in the confirmation. A startup rebase, if needed, uses that tip. With `--base` and without `--continue`, verification uses the pinned tip as its feature baseline. If you omit `--base`, the PR targets the repository's default branch. The selected base must exist and differ from the feature branch. Stage Runner rejects an existing PR with a different base and does not retarget it.

Use `--continue` at a clean completed slice boundary or when all execution tasks are complete. Stage Runner pins the updated `plan.md`, preserves prior writer provenance from the plan and SQLite, and verifies from the merge base of the selected base tip and the candidate. It does not rebase or force-push at startup.

Model flags use `<provider/model>:<thinking>` (for example, `--execute anthropic/claude-opus-4-6:high`). The verify model must differ from all writers and the simplifier. Publication always requires interactive confirmation.

## Live progress
For an active child, the Stage Runner widget shows the turn count, the oldest running tool or time waiting on the model, and the age of the last Pi event. `[stalled?]` indicates 120 seconds without an event or 180 seconds in one tool call. It does not stop the child. The widget and the final summary report agent phase time separately from Rex recovery time. Recovery time shows active work and idle wait.

`/stage-runner-inspect` and `stage_runner_inspect` show wall elapsed time for running attempts. For `execute`, `simplify`, and `verify`, Stage Runner also writes turn count, elapsed time at the last update, and `attempts.last_activity` to SQLite. Wall elapsed time continues to increase if the child stops sending events. Failed and recovered attempts retain the child timing and diagnostics.

## Debugging a failed run
When an execute attempt reports a blocker and leaves a clean checkpoint, Stage Runner displays and records the full reason and next action.

1. Run `/stage-runner-inspect` (or `/stage-runner-inspect <run-id>`) in Pi. The agent can call the read-only `stage_runner_inspect` tool with an optional `run_id` to see up to 20 recent attempts. Both reports distinguish the saved checkpoint SHA from the recorded worktree's live HEAD. Neither changes the checkpoint or resumes the run.
2. Inspect the failed attempt's `error`, `stderr`, and `session: pi --session '<file>'` line.
3. For ad-hoc queries against the SQLite store:
   ```sh
   sqlite3 ~/.pi/agent/stage-runner.db "SELECT id, status, phase, next_stage, outcome FROM runs ORDER BY created_at DESC LIMIT 10;"
   sqlite3 ~/.pi/agent/stage-runner.db "SELECT id, stage, seq, status, error FROM attempts WHERE run_id = '<run-id>';"
   sqlite3 ~/.pi/agent/stage-runner.db "SELECT ts, type, payload_json FROM events WHERE run_id = '<run-id>';"
   ```
4. If a lock remains `uncertain` (for example after an interrupted rebase or recovery pane) or stays `active` after a hard crash, inspect `SELECT * FROM locks;`, confirm the owning PID is no longer running, and check `git status` in the worktree before manually deleting the lock row (`DELETE FROM locks WHERE worktree_path = '<path>';`).

---

## Architecture & Principles (For Future Sessions)
Read this section before modifying `stage-runner/`, `arp-review/`, `plan-review/`, or `_shared/`.

### Design rules (non-negotiable)
1. **Single-writer SQLite store (`~/.pi/agent/stage-runner.db`).**
   - The parent process is the **only** writer to SQLite (`store.ts`, `node:sqlite`, WAL mode, `foreign_keys = ON`).
   - Do **not** add JSON state files (`run.json`, `state.json`, `accepted.json`, `handoff.json`, `verdict-*`, `lock-*`) on disk. All durable state lives in the `locks`, `runs`, `attempts`, `verdicts`, and `events` tables.
   - Only Pi's own session `.jsonl` files (under `~/.pi/agent/stage-runner/runs/<run-id>/.../sessions/`) and ephemeral PR-draft inputs live on disk.
2. **Stdout tool-result handoff for RPC children.**
   - `_shared/handoff.ts` registers `submit_stage_handoff` with strict TypeBox schemas per stage and returns `{ content, details: { stage, payload } }`.
   - `_shared/pi-child.ts` reads `event.result.details` from `tool_execution_end` on Pi's `--mode json` stdout stream and re-validates it in the parent.
   - For `arp-fix`, both workflows pass the pre-fix SHA in `PI_STAGE_RUNNER_ARP_FIX_BASE`. The tool rejects nonexistent or out-of-range full fix SHAs and lists recent eligible SHAs so the fixer can retry in the same session. The parent checks the final candidate again before publication.
   - Never add a fallback JSON-in-prose parser or handoff file path for RPC children.
3. **One typed event bus (`EngineEvent`).**
   - UI widgets, Rex OSC 7501 status, `pr-status:track`, and SQLite `events` all consume typed `EngineEvent` values (`_shared/stage-ui.ts`).
   - Never scrape human-readable notification strings (`startsWith("Published ")`, etc.) to drive behavior.
4. **One generic child spawner (`runChild(spec)`).**
   - `_shared/pi-child.ts` takes an explicit `ChildSpec` (model, prompt, tools/excludeTools, extensions, sessionDir). Never branch on stage names inside `runChild` to guess models or hide special cases.
5. **Keep workflows separated.**
   - `stage-runner/` owns autonomous `plan.md` execution only.
   - `arp-review/` owns standalone `/arp-review` only.
   - `plan-review/` owns `/plan-review` only: one read-only headless `/systematic-review` child per run, with no SQLite state or worktree lock. It accepts only a regular `plan.md` file, not a symlink, because a symlink target can be any tracked file that the follow-up would edit. It rejects the result when the worktree, `HEAD`, or the pinned `plan.md` blob changes, or when the reviewer session used a planning-session model, including a model that the planning session uses while the review runs. Before it shows the clean `/stage-runner` handoff or sends findings, it waits for the planning session to be idle, checks the `HEAD` blob, and uses a final path-scoped `git status` to reject a moved `HEAD` or staged or unstaged plan edits. Because it does not lock the worktree, the follow-up instructs the session to verify the blob and plan status again before editing. Its child sessions live under `~/.pi/agent/plan-review/runs/<run-id>/sessions/`.
   - Shared Git, GitHub, ARP, Pi-child, handoff, and UI helpers live in `_shared/`. Do not duplicate Git/GitHub/ARP loops across extensions.
6. **Keep safety invariants real, avoid local-adversary theater.**
   - **Enforce:** clean worktree before/after every stage, pinned plan blob immutability, independent verifier model check (including session `.jsonl` provenance after recovery), explicit confirmation before any remote write, exact-SHA push + remote/PR head verification, worktree lock, and bounded retries/deadlines.
   - **Avoid:** `O_NOFOLLOW`/`nlink`/`uid` checks on internal files, `data:text/javascript` `--import` argv hacks, or multi-file cross-reconciliation.

### Module dependency DAG
```text
stage-runner/index.ts (thin Pi UI & commands)      arp-review/index.ts (thin Pi UI & commands)      plan-review/index.ts (Pi UI & commands)
        │                                                   │                                              │
        ▼                                                   ▼                                              ▼
stage-runner/engine.ts (flat StageHandler loop)    arp-review/runner.ts (standalone ARP loop)       plan-review/runner.ts (single read-only review child)
  ├── store.ts     (node:sqlite single writer)              │                                              │
  ├── plan.ts      (plan.md slice/task parser)              │                                              │
  ├── startup.ts   (rebase + startup-check + lease push)    │                                              │
  ├── draft.ts     (PR title/body child via submit_stage_handoff)                                          │
  ├── recovery.ts  (Rex recovery pane launcher)             │                                              │
  ├── doctor.ts    (readiness checks)                       │                                              │
  └──────────────────────────┬──────────────────────────────┴──────────────────────────────────────────────┘
                             ▼
  _shared/{git,github,handoff,pi-child,publish,arp,stage-ui,rex,profile,model}.ts
```

### How to extend `stage-runner` cleanly
To add a new stage (for example, a post-simplify linter or pre-merge CI check):
1. Add the stage's strict TypeBox schema and validator in `_shared/handoff.ts` (if it uses a Pi child).
2. Implement a standalone `StageHandler` function `(ctx: StageContext, run: RunRecord) => Promise<StageOutcome>` — do **not** add nested closures inside `executeEngine()`.
3. Register it in `STAGE_HANDLERS` in `stage-runner/engine.ts` and record its attempts/events through `ctx.store`.
4. Add focused unit + integration tests in `stage-runner/` and run `npm run test:all` in `dot_pi/agent/`.
