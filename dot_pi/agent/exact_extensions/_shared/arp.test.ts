import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  anchorFinding,
  ArpOperatorError,
  arpTool,
  reviewPublished,
  validateArpFixIteration,
  type ArpCaller,
  type OpenFinding,
} from "./arp.ts";
import { createGit } from "./git.ts";

const SHA1 = "1".repeat(40);
const SHA2 = "2".repeat(40);

test("reviewPublished requests silent review when paused, returns open findings, then settles fixes and confirms clean", async () => {
  const calls: string[] = [];
  let requested = false;
  let settled = false;

  const arpCall: ArpCaller = async (call) => {
    calls.push(call.name);
    if (call.name === arpTool("get_status")) {
      if (call.head === SHA1) {
        if (!requested) {
          return {
            owner: "ddoghq",
            repo: "demo",
            pull_number: 7,
            status: "REVIEW_STATUS_PAUSED_DRAFT",
            head_sha: SHA1,
            allowed_action: "REVIEW_ACTION_REVIEW_ANYWAY",
          };
        }
        return {
          owner: "ddoghq",
          repo: "demo",
          pull_number: 7,
          status: "REVIEW_STATUS_ISSUES_FOUND",
          head_sha: SHA1,
        };
      }
      return {
        owner: "ddoghq",
        repo: "demo",
        pull_number: 7,
        status: "REVIEW_STATUS_NO_ISSUES_FOUND",
        head_sha: SHA2,
      };
    }
    if (call.name === arpTool("request_review")) {
      requested = true;
      assert.equal(call.input.silent, true);
      assert.equal(call.input.expected_head_sha, SHA1);
      return { owner: "ddoghq", repo: "demo", pull_number: 7, head_sha: SHA1 };
    }
    if (call.name === arpTool("get_findings")) {
      if (call.input.status === "all") {
        return {
          owner: "ddoghq",
          repo: "demo",
          pull_number: 7,
          scope: "pull_request",
          status_filter: "all",
          finding_count: 1,
          findings: [
            {
              finding_id: 42,
              reviewed_sha: SHA1,
              status: settled ? "addressed" : "open",
              settlement: settled ? { resolution: "addressed", fix_commit_sha: SHA2 } : null,
            },
          ],
        };
      }
      if (call.head === SHA1) {
        return {
          owner: "ddoghq",
          repo: "demo",
          pull_number: 7,
          reviewed_sha: SHA1,
          review_in_progress: false,
          finding_count: 1,
          findings: [
            {
              finding_id: 42,
              reviewed_sha: SHA1,
              status: "open",
              settlement: null,
              file_path: "src/app.ts",
              start_line: 10,
              end_line: 12,
              body: "Check nil pointer",
            },
          ],
        };
      }
      return {
        owner: "ddoghq",
        repo: "demo",
        pull_number: 7,
        reviewed_sha: SHA2,
        review_in_progress: false,
        finding_count: 0,
        findings: [],
      };
    }
    if (call.name === arpTool("resolve_finding")) {
      assert.equal(call.input.resolution, "addressed");
      assert.equal(call.input.fix_commit_sha, SHA2);
      settled = true;
      return {
        finding: {
          finding_id: 42,
          reviewed_sha: SHA1,
          status: "addressed",
          settlement: { resolution: "addressed", fix_commit_sha: SHA2 },
        },
      };
    }
    throw new Error(`Unexpected call: ${call.name}`);
  };

  let nowMs = 0;
  const clock = { now: () => nowMs, sleep: async (ms: number) => { nowMs += ms; } };

  // Head 1: request silent review and collect open finding #42
  const open = await reviewPublished({
    repo: "ddoghq/demo",
    number: 7,
    url: "https://github.com/ddoghq/demo/pull/7",
    head: SHA1,
    signal: AbortSignal.timeout(5_000),
    clock,
    checkHead: async () => {},
    call: arpCall,
    onEvent: () => {},
    settlementReason: "Independently verified fix",
  });
  assert.equal(open.length, 1);
  assert.equal(open[0].id, 42);
  assert.ok(calls.includes(arpTool("request_review")));

  // Head 2: settle finding #42 and confirm clean review
  const afterFix = await reviewPublished({
    repo: "ddoghq/demo",
    number: 7,
    url: "https://github.com/ddoghq/demo/pull/7",
    head: SHA2,
    signal: AbortSignal.timeout(5_000),
    clock,
    checkHead: async () => {},
    call: arpCall,
    onEvent: () => {},
    fixes: [{ id: 42, reviewedSha: SHA1, fixSha: SHA2, changeSummary: "Handled nil" }],
    settlementReason: "Independently verified fix",
  });
  assert.equal(afterFix.length, 0);
  assert.equal(settled, true);
  assert.ok(calls.includes(arpTool("resolve_finding")));
});

test("anchorFinding shifts unchanged lines and validateArpFixIteration enforces commit range and needs-operator", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arp-git-"));
  const runGit = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  try {
    runGit("init", "-b", "main");
    runGit("config", "user.email", "test@example.com");
    runGit("config", "user.name", "Test");
    runGit("config", "commit.gpgsign", "false");
    fs.writeFileSync(path.join(dir, "file.txt"), "line1\nline2\nline3\nline4\n");
    runGit("add", "file.txt");
    runGit("commit", "-m", "init");
    const c1 = runGit("rev-parse", "HEAD");

    // Prepend 2 lines above line 3 -> line 3..4 shifts to 5..6
    fs.writeFileSync(path.join(dir, "file.txt"), "top1\ntop2\nline1\nline2\nline3\nline4\n");
    runGit("add", "file.txt");
    runGit("commit", "-m", "shift");
    const c2 = runGit("rev-parse", "HEAD");

    const git = createGit(dir);
    const finding: OpenFinding = {
      id: 1,
      reviewedSha: c1,
      filePath: "file.txt",
      startLine: 3,
      endLine: 4,
      body: "check",
    };
    const anchored = await anchorFinding(git, c2, finding);
    assert.equal(anchored.startLine, 5);
    assert.equal(anchored.endLine, 6);

    // Fix commit c3
    fs.appendFileSync(path.join(dir, "file.txt"), "fixed\n");
    runGit("add", "file.txt");
    runGit("commit", "-m", "fix");
    const c3 = runGit("rev-parse", "HEAD");

    const fixes = await validateArpFixIteration({
      git,
      prev: c2,
      candidate: c3,
      findings: [anchored],
      handoff: {
        schemaVersion: 1,
        stage: "arp-fix",
        summary: "Fixed #1",
        findings: [{ id: 1, disposition: "fixed", fixSha: c3, changeSummary: "Appended fix" }],
      },
    });
    assert.equal(fixes.length, 1);
    assert.equal(fixes[0].fixSha, c3);

    // needs-operator throws ArpOperatorError
    await assert.rejects(
      () =>
        validateArpFixIteration({
          git,
          prev: c2,
          candidate: c2,
          findings: [anchored],
          handoff: {
            schemaVersion: 1,
            stage: "arp-fix",
            summary: "Needs human",
            findings: [{ id: 1, disposition: "needs-operator", reason: "Disputed" }],
          },
        }),
      (err: unknown) => err instanceof ArpOperatorError && err.detail.includes("#1: Disputed"),
    );

    // Fix SHA outside range (c1 is before prev c2) is rejected
    await assert.rejects(
      () =>
        validateArpFixIteration({
          git,
          prev: c2,
          candidate: c3,
          findings: [anchored],
          handoff: {
            schemaVersion: 1,
            stage: "arp-fix",
            summary: "Bad sha",
            findings: [{ id: 1, disposition: "fixed", fixSha: c1, changeSummary: "Wrong commit" }],
          },
        }),
      /outside the fix range/,
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
