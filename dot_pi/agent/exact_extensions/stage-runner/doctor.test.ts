import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { formatDoctorReport, runDoctor } from "./doctor.ts";
import { newRunId, StageStore } from "./store.ts";

function makeTempRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-doctor-"));
  execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["config", "commit.gpgsign", "false"], { cwd: dir, stdio: "ignore" });
  fs.writeFileSync(path.join(dir, "README.md"), "hello\n");
  execFileSync("git", ["add", "README.md"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["commit", "-m", "init"], { cwd: dir, stdio: "ignore" });
  execFileSync("git", ["checkout", "-b", "maruina/demo"], { cwd: dir, stdio: "ignore" });
  return fs.realpathSync(dir);
}

test("runDoctor reports ready on clean feature branch with no SQLite lock", async () => {
  const repo = makeTempRepo();
  const dbPath = path.join(os.tmpdir(), `sr-doctor-${Date.now()}.db`);
  const profilePath = path.join(os.tmpdir(), `sr-profile-${Date.now()}.json`);
  fs.writeFileSync(profilePath, JSON.stringify({ profile: "personal" }));
  try {
    const report = await runDoctor({
      cwd: repo,
      dbPath,
      piVersion: "1.7.0",
      profilePath,
      scopedModels: [
        { provider: "anthropic", id: "claude-opus-4-6" },
        { provider: "google", id: "gemini-4-neon" },
      ],
      checkRex: async () => {},
      inspectTarget: async () => ({
        profile: "personal",
        repo: "maruina/demo",
        url: "git@github.com:maruina/demo.git",
        branch: "maruina/demo",
        base: "main",
        login: "maruina",
        pr: null,
        review: false,
      }),
    });
    assert.equal(report.ok, true);
    assert.match(formatDoctorReport(report), /Stage runner doctor: ready/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(dbPath, { force: true });
    fs.rmSync(profilePath, { force: true });
  }
});

test("runDoctor flags an active SQLite worktree lock as FAIL", async () => {
  const repo = makeTempRepo();
  const dbPath = path.join(os.tmpdir(), `sr-doctor-lock-${Date.now()}.db`);
  const profilePath = path.join(os.tmpdir(), `sr-profile-lock-${Date.now()}.json`);
  fs.writeFileSync(profilePath, JSON.stringify({ profile: "personal" }));
  const store = new StageStore(dbPath);
  store.acquireLock(repo, newRunId(), 4242);
  store.close();

  try {
    const report = await runDoctor({
      cwd: repo,
      dbPath,
      piVersion: "1.7.0",
      profilePath,
      scopedModels: [
        { provider: "anthropic", id: "claude-opus-4-6" },
        { provider: "google", id: "gemini-4-neon" },
      ],
      checkRex: async () => {},
      inspectTarget: async () => ({
        profile: "personal",
        repo: "maruina/demo",
        url: "git@github.com:maruina/demo.git",
        branch: "maruina/demo",
        base: "main",
        login: "maruina",
        pr: null,
        review: false,
      }),
    });
    assert.equal(report.ok, false);
    const lockCheck = report.checks.find((c) => c.name === "Worktree lock");
    assert.equal(lockCheck?.status, "fail");
    assert.match(lockCheck?.detail ?? "", /pid 4242/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(dbPath, { force: true });
    fs.rmSync(profilePath, { force: true });
  }
});
