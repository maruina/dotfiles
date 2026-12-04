import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { newRunId, StageStore } from "./store.ts";

const SHA1 = "1".repeat(40);
const SHA2 = "2".repeat(40);
const MODELS = {
  execute: { provider: "anthropic", id: "claude-opus-4-6", thinking: "high" },
  simplify: { provider: "openai", id: "gpt-5.4", thinking: "medium" },
  verify: { provider: "google", id: "gemini-4-neon", thinking: "high" },
};

test("StageStore manages worktree locks atomically and preserves uncertain locks", () => {
  const store = new StageStore(":memory:");
  try {
    const run1 = newRunId();
    const run2 = newRunId();
    store.acquireLock("/tmp/wt", run1, 100);
    assert.equal(store.ownsLock("/tmp/wt", run1), true);
    assert.throws(() => store.acquireLock("/tmp/wt", run2, 200), /Worktree lock held by run/);

    store.updateLock("/tmp/wt", run1, "uncertain", "rebase failed");
    store.releaseLock("/tmp/wt", run1);
    assert.equal(store.getLock("/tmp/wt")?.status, "uncertain");

    store.updateLock("/tmp/wt", run1, "active", null);
    store.releaseLock("/tmp/wt", run1);
    assert.equal(store.getLock("/tmp/wt"), undefined);
  } finally {
    store.close();
  }
});

test("StageStore persists runs, attempts, verdicts, events, inspection, and cascading prune", () => {
  const store = new StageStore(":memory:");
  try {
    const runId = newRunId();
    const created = store.createRun({
      id: runId,
      status: "running",
      phase: "execute",
      nextStage: "execute",
      worktree: "/tmp/wt",
      planRel: "plans/demo/plan.md",
      planBlob: SHA1,
      branch: "maruina/demo",
      baseBranch: "main",
      baseSha: SHA1,
      originalHead: SHA1,
      currentHead: SHA1,
      pinnedBase: SHA1,
      models: MODELS,
      writers: ["anthropic/claude-opus-4-6"],
      simplifiedBy: null,
      resumedFrom: null,
    });
    assert.equal(created.id, runId);

    const attemptId = store.startAttempt({
      runId,
      stage: "execute",
      seq: 1,
      modelId: "anthropic/claude-opus-4-6",
      headBefore: SHA1,
    });
    store.finishAttempt(attemptId, {
      status: "accepted",
      headAfter: SHA2,
      sessionId: "sess-1",
      sessionFile: "/tmp/sessions/sess-1.jsonl",
      handoff: { schemaVersion: 1, stage: "execute", summary: "Slice 1 done", status: "success" },
      turns: 4,
      elapsedMs: 12_300,
    });

    store.recordVerdict(SHA2, runId, "VERIFIED");
    assert.equal(store.hasVerdict(SHA2), true);
    assert.equal(store.hasVerdict(SHA1), false);

    store.appendEvent(runId, "stage_accepted", { stage: "execute", head: SHA2 });
    store.updateRun(runId, { status: "completed", nextStage: null, currentHead: SHA2, outcome: "VERIFIED" });

    const completed = store.getRun(runId);
    assert.ok(completed);
    const inspection = store.formatRunInspection(completed);
    assert.match(inspection, /Status: completed/);
    assert.match(inspection, /pi --session '\/tmp\/sessions\/sess-1\.jsonl'/);
    assert.match(inspection, /Slice 1 done/);

    const failed = store.startAttempt({ runId, stage: "simplify", seq: 2, modelId: "test/test", headBefore: SHA2 });
    store.updateAttemptProgress(failed, { turns: 2, elapsedMs: 3_000, lastActivity: "running bash" });
    const live = store.listAttempts(runId).at(-1)!;
    assert.equal(live.turns, 2);
    assert.equal(live.elapsedMs, 3_000);
    assert.equal(live.lastActivity, "running bash");
    store.finishAttempt(failed, {
      status: "failed", turns: 3, elapsedMs: 4_000, stderrTail: "diagnostic", error: "missing handoff",
      handoff: { summary: "partial result" },
    });
    store.finishAttempt(failed, { status: "recovered", headAfter: SHA2 });
    const recovered = store.listAttempts(runId).at(-1)!;
    assert.equal(recovered.status, "recovered");
    assert.equal(recovered.turns, 3);
    assert.equal(recovered.elapsedMs, 4_000);
    assert.equal(recovered.error, "missing handoff");
    assert.equal(recovered.stderrTail, "diagnostic");
    assert.equal(recovered.handoffJson, '{"summary":"partial result"}');

    // Prune keeping 0 removes the completed run and cascades to attempts/verdicts/events.
    const pruned = store.pruneCompleted(0);
    assert.deepEqual(pruned, [runId]);
    assert.equal(store.getRun(runId), undefined);
    assert.equal(store.hasVerdict(SHA2), false);
    assert.equal(store.listAttempts(runId).length, 0);
  } finally {
    store.close();
  }
});

test("StageStore creates database and WAL/SHM files with mode 0600", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-store-mode-"));
  const dbPath = path.join(dir, "stage-runner.db");
  const store = new StageStore(dbPath);
  try {
    store.acquireLock("/tmp/wt", newRunId(), 123);
    assert.equal(fs.statSync(dbPath).mode & 0o777, 0o600);
    for (const suffix of ["-wal", "-shm"]) {
      const f = `${dbPath}${suffix}`;
      if (fs.existsSync(f)) {
        assert.equal(fs.statSync(f).mode & 0o777, 0o600, `${f} must be mode 0600`);
      }
    }
  } finally {
    store.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
