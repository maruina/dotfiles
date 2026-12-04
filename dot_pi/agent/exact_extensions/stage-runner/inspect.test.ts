import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import stageRunner, { defaultStatePaths } from "./index.ts";
import { newRunId, StageStore } from "./store.ts";

test("stage_runner_inspect distinguishes a live recovery commit from the checkpoint in WAL", async (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "sr-inspect-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  t.mock.method(os, "homedir", () => home);
  const { dbPath } = defaultStatePaths();
  const tools = new Map<string, Parameters<ExtensionAPI["registerTool"]>[0]>();
  stageRunner({
    on() {},
    registerEntryRenderer() {},
    registerCommand() {},
    registerTool(tool: Parameters<ExtensionAPI["registerTool"]>[0]) { tools.set(tool.name, tool); },
  } as unknown as ExtensionAPI);
  const tool = tools.get("stage_runner_inspect");
  assert.ok(tool);
  const inspect = async (params: { run_id?: string }) => {
    const result = await tool.execute("test", params, undefined, undefined, {} as never);
    return result.content.map((item) => item.type === "text" ? item.text : "").join("\n");
  };

  assert.match(await inspect({}), /No stage-runner runs recorded yet/);
  await assert.rejects(inspect({ run_id: newRunId() }), /Run not found/);
  await assert.rejects(inspect({ run_id: "invalid" }), /Expected one generated run ID/);
  assert.equal(fs.existsSync(path.dirname(dbPath)), false);

  const worktree = path.join(home, "worktree");
  fs.mkdirSync(worktree);
  const git = (...args: string[]) => execFileSync("git", [
    "-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false",
    "-c", "core.hooksPath=/dev/null", ...args,
  ], { cwd: worktree, encoding: "utf8" }).trim();
  git("init", "--initial-branch=feature");
  git("commit", "--allow-empty", "-m", "checkpoint");
  const checkpoint = git("rev-parse", "HEAD");
  git("commit", "--allow-empty", "-m", "recovery commit");
  const live = git("rev-parse", "HEAD");

  const store = new StageStore(dbPath);
  try {
    const id = newRunId();
    const model = { provider: "test", id: "test", thinking: "off" } as const;
    store.createRun({
      id, status: "stopped", phase: "recovery", nextStage: "execute", worktree,
      planRel: "plan.md", planBlob: checkpoint, branch: "feature", baseBranch: "main",
      baseSha: checkpoint, originalHead: checkpoint, currentHead: checkpoint, pinnedBase: checkpoint,
      models: { execute: model, simplify: model, verify: model },
      writers: [], simplifiedBy: null, resumedFrom: null,
    });
    const attemptId = store.startAttempt({ runId: id, stage: "execute", seq: 1, modelId: "test/test", headBefore: checkpoint });
    store.finishAttempt(attemptId, { status: "failed", error: "Execute child did not call submit_stage_handoff" });
    assert.ok(fs.statSync(`${dbPath}-wal`).size > 0);
    fs.chmodSync(dbPath, 0o640);

    const report = await inspect({ run_id: id });
    assert.ok(report.includes(`Checkpoint HEAD: ${checkpoint}`));
    assert.ok(report.includes(`Live worktree HEAD: ${live} (differs from checkpoint)`));
    assert.match(report, /Execute child did not call submit_stage_handoff/);
    assert.equal(await inspect({}), report);

    const running = store.startAttempt({ runId: id, stage: "execute", seq: 2, modelId: "test/test", headBefore: live });
    const sql = new DatabaseSync(dbPath);
    try {
      sql.prepare("UPDATE attempts SET started_at = ? WHERE id = ?").run(new Date(Date.now() - 45_000).toISOString(), running);
      store.updateAttemptProgress(running, { turns: 3, elapsedMs: 2_000, lastActivity: "running bash" });
      const progress = await inspect({ run_id: id });
      assert.match(progress, /execute\[2\] running \(test\/test, 4[5-9]\.\ds, 3 turns/);
      assert.match(progress, /last_activity at 2\.0s: running bash/);

      sql.exec("ALTER TABLE attempts DROP COLUMN last_activity");
      assert.match(await inspect({ run_id: id }), /3 turns/);
      assert.equal(sql.prepare("PRAGMA table_info(attempts)").all().some((c) => c.name === "last_activity"), false);
      for (let i = 0; i < 2; i++) {
        const upgraded = new StageStore(dbPath);
        try {
          const attempt = upgraded.listAttempts(id).at(-1)!;
          assert.equal(attempt.turns, 3);
          assert.equal(attempt.lastActivity, null);
          assert.equal(sql.prepare("PRAGMA table_info(attempts)").all().filter((c) => c.name === "last_activity").length, 1);
        } finally {
          upgraded.close();
        }
      }
    } finally {
      sql.close();
      fs.chmodSync(dbPath, 0o640);
    }
    assert.equal(store.getRun(id)?.currentHead, checkpoint);
    assert.equal(git("rev-parse", "HEAD"), live);
    assert.equal(fs.statSync(dbPath).mode & 0o777, 0o640);

    fs.renameSync(worktree, `${worktree}-moved`);
    const unavailable = await inspect({ run_id: id });
    assert.ok(unavailable.includes(`Checkpoint HEAD: ${checkpoint}`));
    assert.match(unavailable, /Live worktree HEAD: unavailable/);
  } finally {
    store.close();
  }
});
