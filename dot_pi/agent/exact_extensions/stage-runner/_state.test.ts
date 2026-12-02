import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { readRunState, writeRunState, type RunState } from "./_state.ts";

const head = "a".repeat(40);
const state: RunState = {
  schemaVersion: 1,
  runId: "run-123-00000000-0000-4000-8000-000000000000",
  status: "stopped",
  phase: "simplify",
  nextStage: "verify",
  acceptedAttempt: "simplify-3",
  plan: "/repo/plans/feature/plan.md",
  cwd: "/repo",
  branch: "feature",
  base: head,
  blob: head,
  originalHead: head,
  currentHead: head,
  writers: ["provider/writer"],
  simplifiedBy: "provider/simplifier",
  verifies: 0,
  reviewedHeads: 0,
  updatedAt: "2026-12-02T10:00:00.000Z",
};

test("run state is absent until written and replaced atomically as private JSON", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-state-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(readRunState(dir), undefined);
  writeRunState(dir, state);
  assert.deepEqual(readRunState(dir), state);
  const file = path.join(dir, "state.json");
  const previous = fs.openSync(file, "r");
  try {
    const stopped = { ...state, nextStage: null };
    writeRunState(dir, stopped);
    assert.deepEqual(readRunState(dir), stopped);
    assert.equal(fs.readFileSync(previous, "utf8"), JSON.stringify(state) + "\n");
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.deepEqual(fs.readdirSync(dir), ["state.json"]);
  } finally { fs.closeSync(previous); }
});

test("run state rejects invalid or non-private evidence", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-state-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "state.json");
  for (const [key, value] of Object.entries({
    schemaVersion: 2, currentHead: "not-an-oid", nextStage: "publish", status: "paused",
    simplifiedBy: undefined,
  })) {
    fs.writeFileSync(file, JSON.stringify({ ...state, [key]: value }), { mode: 0o600 });
    assert.throws(() => readRunState(dir), /state\.json/, key);
  }
  for (const invalid of ["{", " ".repeat(65537)]) {
    fs.writeFileSync(file, invalid);
    assert.throws(() => readRunState(dir), /state\.json/);
  }
  writeRunState(dir, state);
  fs.chmodSync(file, 0o644);
  assert.throws(() => readRunState(dir), /state\.json/);
  fs.unlinkSync(file);
  fs.symlinkSync("missing", file);
  assert.throws(() => readRunState(dir), /state\.json/);
});
