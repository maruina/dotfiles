# Stage Runner
Run a committed `plan.md` autonomously through execution, simplification, independent verification, GitHub publication, and (in the work profile for `ddoghq/*` and `ddoghq-sandbox/*`) Agentic Review Platform (ARP) review and settlement.

Standalone PR review lives in the separate `arp-review/` extension (`/arp-review`). Independent review of a committed `plan.md` lives in the separate `plan-review/` extension (`/plan-review`). When there are no Critical or High findings, `/plan-review` adds one completion entry to the transcript. The entry shows the finding counts and elapsed review time, followed by the full reviewer summary and the `/stage-runner` command on its own line.

## Commands
- `/stage-runner <plan-path> [--base <branch>] [--continue] [--execute <m>] [--simplify <m>] [--verify <m>]` — execute a committed plan, simplify once, verify independently, and publish the verified commit. You can start from `main` with an absolute path to the plan in the feature worktree.
- `/stage-runner-resume <run-id> [--execute <m>] [--simplify <m>] [--verify <m>]` — resume an interrupted run from an accepted `execute`, `simplify`, or `verify` checkpoint. Resume opens the original worktree and uses the recorded base branch and verification baseline. It does not accept `--base`.
- `/stage-runner-inspect [run-id]` — print a full diagnostic timeline of a run (latest run when omitted): status, branch, HEAD progression, every attempt's duration/turns/status, exact `pi --session '<file>'` command, handoff summary, errors, and stderr tail.
- `/stage-runner-cancel` — cancel the active run cleanly (does not undo completed remote writes).
- `/stage-runner-doctor` — check Pi version, Rex (API revision >= 18), scoped models, worktree cleanliness, SQLite lock state, commit signing, work extensions, GitHub target, and ARP auth.

Use `--base <branch>` for a stacked PR. Stage Runner pins the branch tip from the publication repository and shows the branch in the run summary. A startup rebase, if needed, uses that tip. With `--base` and without `--continue`, verification uses the pinned tip as its feature baseline. If you omit `--base`, the PR targets the repository's default branch. The selected base must exist and differ from the feature branch. Stage Runner rejects an existing PR with a different base and does not retarget it.

Use `--continue` at a clean completed slice boundary or when all execution tasks are complete. Stage Runner pins the updated `plan.md`, preserves prior writer provenance from the plan and SQLite, and verifies from the merge base of the selected base tip and the candidate. It does not rebase or force-push at startup.

Model flags use `<provider/model>:<thinking>` (for example, `--execute anthropic/claude-opus-4-6:high`). The verify model must differ from all writers and the simplifier. After model selection, `/stage-runner` starts without a publication prompt and adds a publication summary immediately before `Run started` in the Pi transcript. If a startup rebase can force-push an existing remote branch, Stage Runner asks for approval before it rebases. `/stage-runner-resume` still asks for publication confirmation. The completion entry in the Pi transcript links to the published PR, including when ARP review finishes after publication.

## Live progress
For an active child, the Stage Runner widget shows the turn count, the oldest running tool or time waiting on the model, and the age of the last Pi event. `[stalled?]` indicates 120 seconds without an event or 180 seconds in one tool call. It does not stop the child. The widget and the final summary report agent phase time separately from Rex recovery time. Recovery time shows active work and idle wait.

`/stage-runner-inspect` and `stage_runner_inspect` show wall elapsed time for running attempts. For `execute`, `simplify`, `verify`, and headless `repair`, Stage Runner also writes turn count, elapsed time at the last update, and `attempts.last_activity` to SQLite. Wall elapsed time continues to increase if the child stops sending events. Failed and recovered attempts retain the child timing and diagnostics.

## Automatic and interactive recovery
When `verify` returns `BLOCKED` before the third verification launch, Stage Runner tries one headless repair with the `execute` model. It passes mode-`0o600` `failure.txt` and `findings.json` to the repair child. `findings.json` contains the complete validated verify handoff. The child reports its result with the `repair` handoff and saves its Pi session under `verify-<seq>/repair-sessions`. Stage Runner runs `verify` again if the repair leaves a clean descendant commit, preserves the committed `plan.md`, and uses no verifier model. A change to the committed plan or use of the verifier model stops the run. These repairs do not run during ARP settlement.

If the headless repair cannot complete, Stage Runner opens a Rex recovery pane with a separate `recovery-sessions` directory. The pane can read the findings and both failure reasons. Stage Runner removes the two recovery inputs when that repair and recovery cycle ends.

If `verify` exits without a handoff or reports a transient connection failure, Stage Runner checks that `HEAD`, the branch, and the worktree are unchanged. It can then retry once in a fresh session without starting a repair child. Stage Runner opens a Rex pane after a second eligible failure only if another verification launch remains. The limit is three verification launches before publication.

If `execute` or `simplify` hits its wall timeout, encounters a transient child error, or exits without a handoff, Stage Runner can resume the saved session once. The parent checks the session model, worktree lock, branch, and `HEAD` ancestry before it resumes. `PI_STAGE_RUNNER_RETRY_BACKOFF_MS` sets the delay for transient verify retries and transient writer resumes. The default is `15000` milliseconds. Set it to `0` to skip the delay. Cancellation stops a pending retry.

Exit Pi in the Rex recovery pane to continue. Stage Runner checks the worktree, commits, and session model before it advances. It asks **Accept recovered writer?** only if `simplify` recovery made no commit. This approval applies only to the recovered writer.

## Debugging a failed run
When `/stage-runner` or `/stage-runner-resume` stops with an error after it records a run ID, it requests a read-only diagnosis in the parent Pi session after it clears the progress display. The request tells the agent to inspect that exact run, explain the cause and what the saved checkpoint means for recovery, and identify the next action for the user. It does not authorize edits, commits, resume, retry, publication, or any other change to runner state.

When an execute attempt reports a blocker and leaves a clean checkpoint, Stage Runner also displays and records the full reason and next action. If automatic diagnosis is unavailable or you want the full timeline, inspect the run manually:

1. Run `/stage-runner-inspect <run-id>` in Pi (omit the ID only to inspect the latest run). The agent can call the read-only `stage_runner_inspect` tool with an optional `run_id` to see up to 20 recent attempts. Both reports distinguish the saved checkpoint SHA from the recorded worktree's live HEAD. Neither changes the checkpoint or resumes the run.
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
   - On-disk inputs include Pi session `.jsonl` files, ephemeral PR-draft inputs, and mode-`0o600` recovery inputs. Stage Runner removes `failure.txt` and `findings.json` after the headless repair and Rex fallback cycle. SQLite remains the sole durable state store.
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
   - **Enforce:** clean worktree before/after every stage, pinned plan blob immutability, independent verifier model check (including session `.jsonl` provenance after recovery), publication authorization from `/stage-runner` invocation, explicit approval for a possible startup force-push, interactive publication confirmation on resume, exact-SHA push + remote/PR head verification, worktree lock, and bounded retries/deadlines.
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
