import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { appendRunEvent, hasVerdictMarker, readRunState, writeRunState, writeVerdictMarker, type RunState } from "./_state.ts";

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

test("run state validates optional recovery metadata", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-state-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const recovery = { stage: "verify", failureFile: "/run/failure.txt", attemptDir: "/run/verify-1" } as const;
  for (const valid of [recovery, { ...recovery, blockId: "block:fixture-recovery", working: true }]) {
    const next = { ...state, recovery: valid };
    writeRunState(dir, next);
    assert.deepEqual(readRunState(dir), next);
  }
  for (const invalid of [null, [], { ...recovery, stage: "publish" }, { ...recovery, blockId: "session:fixture" },
    { ...recovery, failureFile: "failure.txt" }, { ...recovery, attemptDir: "verify-1" }, { ...recovery, working: "true" }]) {
    fs.writeFileSync(path.join(dir, "state.json"), JSON.stringify({ ...state, recovery: invalid }));
    assert.throws(() => readRunState(dir), /^Error: Invalid state\.json schema$/);
  }
});

test("run events append private NDJSON and reject unsafe destinations and oversized lines", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stage-events-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "events.jsonl");
  const header = { schemaVersion: 1, ts: state.updatedAt, runId: state.runId } as const;
  const start = { ...header, type: "run-start", plan: state.plan, branch: state.branch } as const;
  const end = { ...header, type: "run-end", status: "completed", outcome: "VERIFIED", resume: null } as const;
  appendRunEvent(dir, start);
  appendRunEvent(dir, end);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const expected = [start, end].map(record => JSON.stringify(record) + "\n").join("");
  assert.equal(fs.readFileSync(file, "utf8"), expected);
  assert.throws(() => appendRunEvent(dir, { ...end, outcome: "é".repeat(8192) }), /16 KiB/);
  fs.chmodSync(file, 0o644);
  assert.throws(() => appendRunEvent(dir, start), /private/);
  fs.chmodSync(file, 0o600);
  const target = path.join(dir, "target");
  fs.renameSync(file, target);
  fs.symlinkSync(target, file);
  assert.throws(() => appendRunEvent(dir, start), { code: "ELOOP" });
  assert.equal(fs.readFileSync(target, "utf8"), expected);
});

test("a private verdict marker invalidates only its commit; any path entry counts", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "stage-verdict-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "verdict-" + head);
  assert.equal(hasVerdictMarker(root, head), false);
  writeVerdictMarker(root, head);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(hasVerdictMarker(root, head), true);
  assert.equal(hasVerdictMarker(root, "b".repeat(40)), false);
  fs.unlinkSync(file);
  fs.symlinkSync("missing", file);
  assert.equal(hasVerdictMarker(root, head), true);
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  assert.equal(hasVerdictMarker(root, head), true);
  assert.throws(() => writeVerdictMarker(root, "../bad"), /invalid.*head/i);
  assert.throws(() => hasVerdictMarker(root, "../bad"), /invalid.*head/i);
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
