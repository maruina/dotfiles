import { randomUUID } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ModelChoice } from "../_shared/pi-child.ts";
import type { Phase } from "../_shared/stage-ui.ts";

export type ResumableStage = "execute" | "simplify" | "verify";
export type RunStatus = "running" | "stopped" | "completed" | "uncertain";
export type AttemptStatus = "running" | "accepted" | "blocked" | "recovered" | "failed";

export type StageModels = Record<ResumableStage, ModelChoice>;

export type LockRecord = {
  worktreePath: string;
  runId: string;
  pid: number;
  status: "active" | "uncertain";
  detail: string | null;
  updatedAt: string;
};

export type RunRecord = {
  id: string;
  status: RunStatus;
  phase: Phase | "init";
  nextStage: ResumableStage | null;
  worktree: string;
  planRel: string;
  planBlob: string;
  branch: string;
  baseBranch: string;
  baseSha: string;
  originalHead: string;
  currentHead: string;
  pinnedBase: string | null;
  models: StageModels;
  writers: string[];
  simplifiedBy: string | null;
  verifies: number;
  reviewedHeads: number;
  prUrl: string | null;
  prNumber: number | null;
  resumedFrom: string | null;
  outcome: string | null;
  createdAt: string;
  updatedAt: string;
};

export type AttemptRecord = {
  id: number;
  runId: string;
  stage: string;
  seq: number;
  modelId: string;
  headBefore: string;
  headAfter: string | null;
  sessionId: string | null;
  sessionFile: string | null;
  status: AttemptStatus;
  handoffJson: string | null;
  stderrTail: string | null;
  error: string | null;
  turns: number;
  elapsedMs: number;
  lastActivity: string | null;
  startedAt: string;
  finishedAt: string | null;
};

export type EventRecord = {
  id: number;
  runId: string;
  ts: string;
  type: string;
  payload: Record<string, unknown>;
};

export const RUN_ID_PATTERN = /^run-\d{1,16}-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function newRunId(): string {
  return `run-${Date.now()}-${randomUUID()}`;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS locks (
  worktree_path TEXT PRIMARY KEY,
  run_id        TEXT NOT NULL,
  pid           INTEGER NOT NULL,
  status        TEXT NOT NULL,
  detail        TEXT,
  updated_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id             TEXT PRIMARY KEY,
  status         TEXT NOT NULL,
  phase          TEXT NOT NULL,
  next_stage     TEXT,
  worktree       TEXT NOT NULL,
  plan_rel       TEXT NOT NULL,
  plan_blob      TEXT NOT NULL,
  branch         TEXT NOT NULL,
  base_branch    TEXT NOT NULL,
  base_sha       TEXT NOT NULL,
  original_head  TEXT NOT NULL,
  current_head   TEXT NOT NULL,
  pinned_base    TEXT,
  models_json    TEXT NOT NULL,
  writers_json   TEXT NOT NULL,
  simplified_by  TEXT,
  verifies       INTEGER NOT NULL DEFAULT 0,
  reviewed_heads INTEGER NOT NULL DEFAULT 0,
  pr_url         TEXT,
  pr_number      INTEGER,
  resumed_from   TEXT,
  outcome        TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attempts (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  stage        TEXT NOT NULL,
  seq          INTEGER NOT NULL,
  model_id     TEXT NOT NULL,
  head_before  TEXT NOT NULL,
  head_after   TEXT,
  session_id   TEXT,
  session_file TEXT,
  status       TEXT NOT NULL,
  handoff_json TEXT,
  stderr_tail  TEXT,
  error        TEXT,
  turns        INTEGER NOT NULL DEFAULT 0,
  elapsed_ms   INTEGER NOT NULL DEFAULT 0,
  started_at   TEXT NOT NULL,
  finished_at  TEXT
);

CREATE TABLE IF NOT EXISTS verdicts (
  head_sha   TEXT PRIMARY KEY,
  run_id     TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  verdict    TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id       TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  ts           TEXT NOT NULL,
  type         TEXT NOT NULL,
  payload_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attempts_run_id ON attempts(run_id, id);
CREATE INDEX IF NOT EXISTS idx_events_run_id ON events(run_id, id);
CREATE INDEX IF NOT EXISTS idx_runs_created_at ON runs(created_at DESC);
`;

function rowToRun(row: Record<string, unknown>): RunRecord {
  return {
    id: String(row.id),
    status: row.status as RunStatus,
    phase: row.phase as RunRecord["phase"],
    nextStage: (row.next_stage as ResumableStage | null) ?? null,
    worktree: String(row.worktree),
    planRel: String(row.plan_rel),
    planBlob: String(row.plan_blob),
    branch: String(row.branch),
    baseBranch: String(row.base_branch),
    baseSha: String(row.base_sha),
    originalHead: String(row.original_head),
    currentHead: String(row.current_head),
    pinnedBase: (row.pinned_base as string | null) ?? null,
    models: JSON.parse(String(row.models_json)) as StageModels,
    writers: JSON.parse(String(row.writers_json)) as string[],
    simplifiedBy: (row.simplified_by as string | null) ?? null,
    verifies: Number(row.verifies ?? 0),
    reviewedHeads: Number(row.reviewed_heads ?? 0),
    prUrl: (row.pr_url as string | null) ?? null,
    prNumber: row.pr_number === null || row.pr_number === undefined ? null : Number(row.pr_number),
    resumedFrom: (row.resumed_from as string | null) ?? null,
    outcome: (row.outcome as string | null) ?? null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function rowToAttempt(row: Record<string, unknown>): AttemptRecord {
  return {
    id: Number(row.id),
    runId: String(row.run_id),
    stage: String(row.stage),
    seq: Number(row.seq),
    modelId: String(row.model_id),
    headBefore: String(row.head_before),
    headAfter: (row.head_after as string | null) ?? null,
    sessionId: (row.session_id as string | null) ?? null,
    sessionFile: (row.session_file as string | null) ?? null,
    status: row.status as AttemptStatus,
    handoffJson: (row.handoff_json as string | null) ?? null,
    stderrTail: (row.stderr_tail as string | null) ?? null,
    error: (row.error as string | null) ?? null,
    turns: Number(row.turns ?? 0),
    elapsedMs: Number(row.elapsed_ms ?? 0),
    lastActivity: (row.last_activity as string | null) ?? null,
    startedAt: String(row.started_at),
    finishedAt: (row.finished_at as string | null) ?? null,
  };
}

export class StageStore {
  readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(dbPath: string, options?: { readOnly?: boolean }) {
    this.dbPath = dbPath;
    if (options?.readOnly) {
      this.db = new DatabaseSync(dbPath, { readOnly: true, timeout: 5_000 });
      return;
    }
    if (dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.transaction(() => {
      this.db.exec(SCHEMA_SQL);
      if (!this.db.prepare("PRAGMA table_info(attempts)").all().some((column) => column.name === "last_activity")) {
        this.db.exec("ALTER TABLE attempts ADD COLUMN last_activity TEXT");
      }
      this.db.exec("PRAGMA user_version = 1;");
    });
    if (dbPath !== ":memory:") {
      for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
        if (fs.existsSync(file)) {
          try {
            fs.chmodSync(file, 0o600);
          } catch {
            // Best-effort permission tightening.
          }
        }
      }
    }
  }

  close(): void {
    this.db.close();
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // Ignore rollback error if transaction was already closed.
      }
      throw error;
    }
  }

  // --- Locks ---

  acquireLock(worktreePath: string, runId: string, pid = process.pid): void {
    const now = new Date().toISOString();
    try {
      this.db
        .prepare(
          "INSERT INTO locks (worktree_path, run_id, pid, status, detail, updated_at) VALUES (?, ?, ?, 'active', NULL, ?)",
        )
        .run(worktreePath, runId, pid, now);
    } catch {
      const existing = this.getLock(worktreePath);
      throw new Error(
        existing
          ? `Worktree lock held by run ${existing.runId} (pid ${existing.pid}, status ${existing.status})`
          : `Worktree lock already held for ${worktreePath}`,
      );
    }
  }

  getLock(worktreePath: string): LockRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM locks WHERE worktree_path = ?")
      .get(worktreePath) as Record<string, unknown> | undefined;
    if (!row) return undefined;
    return {
      worktreePath: String(row.worktree_path),
      runId: String(row.run_id),
      pid: Number(row.pid),
      status: row.status as "active" | "uncertain",
      detail: (row.detail as string | null) ?? null,
      updatedAt: String(row.updated_at),
    };
  }

  ownsLock(worktreePath: string, runId: string): boolean {
    const lock = this.getLock(worktreePath);
    return lock !== undefined && lock.runId === runId;
  }

  updateLock(worktreePath: string, runId: string, status: "active" | "uncertain", detail: string | null = null): void {
    const result = this.db
      .prepare("UPDATE locks SET status = ?, detail = ?, updated_at = ? WHERE worktree_path = ? AND run_id = ?")
      .run(status, detail, new Date().toISOString(), worktreePath, runId);
    if (result.changes === 0) throw new Error(`Lost lock ownership for ${worktreePath}`);
  }

  releaseLock(worktreePath: string, runId: string): void {
    this.db.prepare("DELETE FROM locks WHERE worktree_path = ? AND run_id = ? AND status != 'uncertain'").run(worktreePath, runId);
  }

  // --- Runs ---

  createRun(input: Omit<RunRecord, "createdAt" | "updatedAt" | "verifies" | "reviewedHeads" | "prUrl" | "prNumber" | "outcome"> & {
    verifies?: number;
    reviewedHeads?: number;
    prUrl?: string | null;
    prNumber?: number | null;
    outcome?: string | null;
  }): RunRecord {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO runs (
          id, status, phase, next_stage, worktree, plan_rel, plan_blob, branch, base_branch,
          base_sha, original_head, current_head, pinned_base, models_json, writers_json,
          simplified_by, verifies, reviewed_heads, pr_url, pr_number, resumed_from, outcome,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.id,
        input.status,
        input.phase,
        input.nextStage,
        input.worktree,
        input.planRel,
        input.planBlob,
        input.branch,
        input.baseBranch,
        input.baseSha,
        input.originalHead,
        input.currentHead,
        input.pinnedBase,
        JSON.stringify(input.models),
        JSON.stringify(input.writers),
        input.simplifiedBy,
        input.verifies ?? 0,
        input.reviewedHeads ?? 0,
        input.prUrl ?? null,
        input.prNumber ?? null,
        input.resumedFrom,
        input.outcome ?? null,
        now,
        now,
      );
    return this.getRun(input.id)!;
  }

  getRun(runId: string): RunRecord | undefined {
    const row = this.db.prepare("SELECT * FROM runs WHERE id = ?").get(runId) as Record<string, unknown> | undefined;
    return row ? rowToRun(row) : undefined;
  }

  getLatestRun(worktree?: string): RunRecord | undefined {
    const row = (
      worktree
        ? this.db.prepare("SELECT * FROM runs WHERE worktree = ? ORDER BY created_at DESC LIMIT 1").get(worktree)
        : this.db.prepare("SELECT * FROM runs ORDER BY created_at DESC LIMIT 1").get()
    ) as Record<string, unknown> | undefined;
    return row ? rowToRun(row) : undefined;
  }

  getBranchWriters(worktree: string, branch: string): string[] {
    const rows = this.db
      .prepare("SELECT writers_json, simplified_by FROM runs WHERE worktree = ? AND branch = ?")
      .all(worktree, branch) as Array<{ writers_json: string; simplified_by: string | null }>;
    const writers = new Set<string>();
    for (const row of rows) {
      try {
        for (const w of JSON.parse(row.writers_json) as unknown[]) {
          if (typeof w === "string" && w) writers.add(w);
        }
      } catch {
        // Ignore malformed historical writers_json.
      }
      if (row.simplified_by) writers.add(row.simplified_by);
    }
    return [...writers];
  }

  updateRun(
    runId: string,
    patch: Partial<
      Pick<
        RunRecord,
        | "status"
        | "phase"
        | "nextStage"
        | "baseSha"
        | "currentHead"
        | "writers"
        | "simplifiedBy"
        | "verifies"
        | "reviewedHeads"
        | "prUrl"
        | "prNumber"
        | "outcome"
      >
    >,
  ): RunRecord {
    const sets: string[] = [];
    const values: (string | number | null)[] = [];
    const add = (col: string, val: string | number | null) => {
      sets.push(`${col} = ?`);
      values.push(val);
    };
    if (patch.status !== undefined) add("status", patch.status);
    if (patch.phase !== undefined) add("phase", patch.phase);
    if (patch.nextStage !== undefined) add("next_stage", patch.nextStage);
    if (patch.baseSha !== undefined) add("base_sha", patch.baseSha);
    if (patch.currentHead !== undefined) add("current_head", patch.currentHead);
    if (patch.writers !== undefined) add("writers_json", JSON.stringify(patch.writers));
    if (patch.simplifiedBy !== undefined) add("simplified_by", patch.simplifiedBy);
    if (patch.verifies !== undefined) add("verifies", patch.verifies);
    if (patch.reviewedHeads !== undefined) add("reviewed_heads", patch.reviewedHeads);
    if (patch.prUrl !== undefined) add("pr_url", patch.prUrl);
    if (patch.prNumber !== undefined) add("pr_number", patch.prNumber);
    if (patch.outcome !== undefined) add("outcome", patch.outcome);
    add("updated_at", new Date().toISOString());
    values.push(runId);

    this.db.prepare(`UPDATE runs SET ${sets.join(", ")} WHERE id = ?`).run(...values);
    return this.getRun(runId)!;
  }

  // --- Attempts ---

  startAttempt(input: {
    runId: string;
    stage: string;
    seq: number;
    modelId: string;
    headBefore: string;
  }): number {
    const res = this.db
      .prepare(
        `INSERT INTO attempts (run_id, stage, seq, model_id, head_before, status, started_at)
         VALUES (?, ?, ?, ?, ?, 'running', ?)`,
      )
      .run(input.runId, input.stage, input.seq, input.modelId, input.headBefore, new Date().toISOString());
    return Number(res.lastInsertRowid);
  }

  updateAttemptProgress(attemptId: number, progress: { turns: number; elapsedMs: number; lastActivity: string }): void {
    this.db.prepare(
      "UPDATE attempts SET turns = ?, elapsed_ms = ?, last_activity = ? WHERE id = ? AND status = 'running'",
    ).run(progress.turns, progress.elapsedMs, progress.lastActivity, attemptId);
  }

  finishAttempt(
    attemptId: number,
    update: {
      status: Exclude<AttemptStatus, "running">;
      headAfter?: string | null;
      sessionId?: string | null;
      sessionFile?: string | null;
      handoff?: unknown;
      stderrTail?: string | null;
      error?: string | null;
      turns?: number;
      elapsedMs?: number;
    },
  ): void {
    this.db
      .prepare(
        `UPDATE attempts
         SET status = ?, head_after = ?, session_id = ?, session_file = ?,
             handoff_json = COALESCE(?, handoff_json), stderr_tail = COALESCE(?, stderr_tail),
             error = COALESCE(?, error), turns = COALESCE(?, turns), elapsed_ms = COALESCE(?, elapsed_ms), finished_at = ?
         WHERE id = ?`,
      )
      .run(
        update.status,
        update.headAfter ?? null,
        update.sessionId ?? null,
        update.sessionFile ?? null,
        update.handoff !== undefined ? JSON.stringify(update.handoff) : null,
        update.stderrTail ? update.stderrTail.slice(-16_384) : null,
        update.error ?? null,
        update.turns ?? null,
        update.elapsedMs ?? null,
        new Date().toISOString(),
        attemptId,
      );
  }

  listAttempts(runId: string, limit = -1): AttemptRecord[] {
    const rows = this.db.prepare("SELECT * FROM attempts WHERE run_id = ? ORDER BY id DESC LIMIT ?")
      .all(runId, limit) as Record<string, unknown>[];
    return rows.reverse().map(rowToAttempt);
  }

  // --- Verdicts ---

  recordVerdict(headSha: string, runId: string, verdict: "VERIFIED" | "BLOCKED" | "INVALIDATED"): void {
    this.db
      .prepare(
        `INSERT INTO verdicts (head_sha, run_id, verdict, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(head_sha) DO UPDATE SET verdict = excluded.verdict, run_id = excluded.run_id`,
      )
      .run(headSha, runId, verdict, new Date().toISOString());
  }

  hasVerdict(headSha: string): boolean {
    const row = this.db.prepare("SELECT 1 FROM verdicts WHERE head_sha = ?").get(headSha);
    return row !== undefined;
  }

  // --- Events ---

  appendEvent(runId: string, type: string, payload: Record<string, unknown>): void {
    this.db
      .prepare("INSERT INTO events (run_id, ts, type, payload_json) VALUES (?, ?, ?, ?)")
      .run(runId, new Date().toISOString(), type, JSON.stringify(payload));
  }

  listEvents(runId: string, limit = 100): EventRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM events WHERE run_id = ? ORDER BY id ASC LIMIT ?")
      .all(runId, limit) as Record<string, unknown>[];
    return rows.map((row) => ({
      id: Number(row.id),
      runId: String(row.run_id),
      ts: String(row.ts),
      type: String(row.type),
      payload: JSON.parse(String(row.payload_json)) as Record<string, unknown>,
    }));
  }

  // --- Retention ---

  pruneCompleted(keep = 100, preserveRunId?: string): string[] {
    const rows = this.db
      .prepare("SELECT id FROM runs WHERE status IN ('completed', 'stopped') ORDER BY created_at DESC")
      .all() as Array<{ id: string }>;
    const toDelete = rows
      .slice(keep)
      .map((r) => r.id)
      .filter((id) => id !== preserveRunId);
    if (toDelete.length === 0) return [];
    this.transaction(() => {
      const del = this.db.prepare("DELETE FROM runs WHERE id = ?");
      for (const id of toDelete) del.run(id);
    });
    return toDelete;
  }

  // --- Debuggability ---

  formatRunInspection(run: RunRecord, attemptLimit?: number): string {
    const attempts = this.listAttempts(run.id, attemptLimit);
    const lock = this.getLock(run.worktree);
    const lines: string[] = [
      `Run: ${run.id}`,
      `Status: ${run.status} (phase: ${run.phase}, nextStage: ${run.nextStage ?? "none"})`,
      `Worktree: ${run.worktree} (branch: ${run.branch} -> ${run.baseBranch})`,
      `Plan: ${run.planRel} (blob: ${run.planBlob.slice(0, 12)})`,
      `Base HEAD: ${run.baseSha}`,
      `Checkpoint HEAD: ${run.currentHead}`,
      `Writers: ${run.writers.join(", ") || "none"}${run.simplifiedBy ? ` | Simplifier: ${run.simplifiedBy}` : ""}`,
      `Verifies: ${run.verifies} | Reviewed heads: ${run.reviewedHeads}`,
    ];
    if (run.prUrl) lines.push(`PR: ${run.prUrl}`);
    if (run.resumedFrom) lines.push(`Resumed from: ${run.resumedFrom}`);
    if (run.outcome) lines.push(`Outcome: ${run.outcome}`);
    if (lock) lines.push(`Lock: ${lock.status} (run ${lock.runId}, pid ${lock.pid}${lock.detail ? `, ${lock.detail}` : ""})`);

    lines.push("", `${attemptLimit === undefined ? "Attempts" : "Recent attempts"} (${attempts.length}):`);
    for (const a of attempts) {
      const elapsedMs = a.status === "running" ? Math.max(0, Date.now() - Date.parse(a.startedAt)) : a.elapsedMs;
      const sec = (elapsedMs / 1000).toFixed(1);
      const headDiff = a.headAfter && a.headAfter !== a.headBefore
        ? `${a.headBefore.slice(0, 8)}->${a.headAfter.slice(0, 8)}`
        : a.headBefore.slice(0, 8);
      lines.push(`  #${a.id} ${a.stage}[${a.seq}] ${a.status} (${a.modelId}, ${sec}s, ${a.turns} turns, ${headDiff})`);
      if (a.status === "running" && a.lastActivity) {
        lines.push(`      last_activity at ${(a.elapsedMs / 1000).toFixed(1)}s: ${a.lastActivity}`);
      }
      if (a.sessionFile) lines.push(`      session: pi --session '${a.sessionFile}'`);
      if (a.error) lines.push(`      error: ${a.error}`);
      if (a.handoffJson) {
        try {
          const parsed = JSON.parse(a.handoffJson) as { summary?: string; status?: string };
          if (parsed.summary) lines.push(`      handoff (${parsed.status ?? "ok"}): ${parsed.summary.slice(0, 200)}`);
        } catch {
          // Ignore malformed JSON.
        }
      }
      if (a.stderrTail && (a.status === "failed" || a.status === "blocked" || a.status === "recovered")) {
        lines.push(`      stderr: ${a.stderrTail.slice(-300).replace(/\s+/g, " ")}`);
      }
    }
    return lines.join("\n");
  }
}
