import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Fake `pi --mode json` child. PLAN_REVIEW_STUB_MODE selects its behavior.
export const PI_STUB = path.join(import.meta.dirname, "pi-stub.mjs");

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Creates a temporary repository on branch `maruina/demo` with a committed `plans/demo/plan.md`. */
export function createPlanReviewHarness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "plan-review-test-"));
  const repoDir = path.join(root, "repo");
  const profilePath = path.join(root, "profile.json");
  fs.mkdirSync(path.join(repoDir, "plans", "demo"), { recursive: true });
  fs.writeFileSync(profilePath, JSON.stringify({ profile: "personal" }));
  git(repoDir, "init", "-b", "main");
  git(repoDir, "config", "user.email", "test@example.com");
  git(repoDir, "config", "user.name", "Test");
  git(repoDir, "config", "commit.gpgsign", "false");
  git(repoDir, "checkout", "-b", "maruina/demo");
  fs.writeFileSync(path.join(repoDir, "plans", "demo", "plan.md"), "# Demo Plan\n\n- [ ] Edit app.ts\n");
  git(repoDir, "add", ".");
  git(repoDir, "commit", "-m", "docs: add demo plan");
  return {
    root,
    repoDir: fs.realpathSync(repoDir),
    runsDir: path.join(root, "runs"),
    profilePath,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

export type PlanReviewHarness = ReturnType<typeof createPlanReviewHarness>;
