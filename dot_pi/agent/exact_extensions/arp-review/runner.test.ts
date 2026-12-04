import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ArpOperatorError, arpTool, partitionFindingFixes, type ArpCaller } from "../_shared/arp.ts";
import { StageStore } from "../stage-runner/store.ts";
import { parseArpReviewArgs, runArpReview } from "./runner.ts";

const SHA = "b".repeat(40);
const MODEL = { provider: "anthropic", id: "claude-opus-4-6", thinking: "high" };

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function createArpHarness(options?: { prHeadOverride?: string }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arp-review-test-"));
  const remoteDir = path.join(root, "origin.git");
  const repoDir = path.join(root, "repo");
  const binDir = path.join(root, "bin");
  const dbPath = path.join(root, "stage-runner.db");
  const runsDir = path.join(root, "runs");
  const profilePath = path.join(root, "profile.json");
  const overrideFile = path.join(root, "pr-head-override.txt");

  fs.mkdirSync(remoteDir, { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(profilePath, JSON.stringify({ profile: "work" }));
  fs.writeFileSync(overrideFile, options?.prHeadOverride ?? "");

  git(remoteDir, "init", "--bare", "-b", "main");
  git(repoDir, "init", "-b", "main");
  git(repoDir, "config", "user.email", "test@example.com");
  git(repoDir, "config", "user.name", "Test");
  git(repoDir, "config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(repoDir, "app.ts"), "export const x = 1;\n");
  git(repoDir, "add", "app.ts");
  git(repoDir, "commit", "-m", "chore: init");
  git(repoDir, "remote", "add", "origin", "git@github.com:ddoghq/demo.git");
  git(repoDir, "push", "-u", remoteDir, "main");
  git(repoDir, "update-ref", "refs/remotes/origin/main", git(repoDir, "rev-parse", "HEAD"));
  git(repoDir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");

  git(repoDir, "checkout", "-b", "maruina/demo");
  fs.appendFileSync(path.join(repoDir, "app.ts"), "export const y = 2;\n");
  git(repoDir, "add", "app.ts");
  git(repoDir, "commit", "-m", "feat: add y");
  git(repoDir, "push", "-u", remoteDir, "maruina/demo");
  const initialHead = git(repoDir, "rev-parse", "HEAD");
  const mainSha = git(repoDir, "rev-parse", "main");

  const sshBin = path.join(binDir, "ssh");
  fs.writeFileSync(
    sshBin,
    `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    -T)
      echo "Hi matteo-ruina_ddog! You've successfully authenticated, but GitHub does not provide shell access." >&2
      exit 1
      ;;
    git-upload-pack*)
      exec git-upload-pack ${JSON.stringify(remoteDir)}
      ;;
    git-receive-pack*)
      exec git-receive-pack ${JSON.stringify(remoteDir)}
      ;;
  esac
done
exit 1
`,
    { mode: 0o755 },
  );

  const ghBin = path.join(binDir, "gh");
  fs.writeFileSync(
    ghBin,
    `#!${process.execPath}
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const args = process.argv.slice(2);
const remoteDir = ${JSON.stringify(remoteDir)};
const overrideFile = ${JSON.stringify(overrideFile)};

if (args[0] === "auth" && args[1] === "token") {
  console.log("fake-token");
} else if (args[0] === "api" && args[1] === "user") {
  console.log(JSON.stringify({ login: "matteo-ruina_ddog" }));
} else if (args[0] === "api" && args[1] === "repos/ddoghq/demo") {
  console.log(JSON.stringify({ full_name: "ddoghq/demo", fork: false, default_branch: "main" }));
} else if (args[0] === "api" && args[1].startsWith("repos/ddoghq/demo/rules/branches/")) {
  console.log("[]");
} else if (args[0] === "api" && args[1].startsWith("repos/ddoghq/demo/branches/")) {
  console.log(JSON.stringify({ protected: false }));
} else if (args[0] === "pr" && args[1] === "list") {
  const override = fs.readFileSync(overrideFile, "utf8").trim();
  const head = override || execFileSync("git", ["--git-dir", remoteDir, "rev-parse", "refs/heads/maruina/demo"], { encoding: "utf8" }).trim();
  console.log(JSON.stringify([{
    number: 9,
    url: "https://github.com/ddoghq/demo/pull/9",
    headRefOid: head,
    headRefName: "maruina/demo",
    baseRefName: "main",
    headRepository: { name: "demo" },
    headRepositoryOwner: { login: "ddoghq" },
    isCrossRepository: false,
  }]));
} else {
  process.stderr.write("Unexpected gh args: " + JSON.stringify(args) + "\\n");
  process.exit(1);
}
`,
    { mode: 0o755 },
  );

  const piBin = path.join(binDir, "pi-arp-stub.mjs");
  fs.writeFileSync(
    piBin,
    `import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";

const stage = process.env.PI_STAGE_RUNNER_STAGE;
const mode = process.env.ARP_STUB_MODE || "fix-clean";
const outOfRangeSha = process.env.ARP_BAD_SHA || "";
const cwd = process.cwd();
const before = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
if (process.env.PI_STAGE_RUNNER_ARP_FIX_BASE !== before) throw new Error("Incorrect ARP fix base");
const args = process.argv.slice(2);
const sessionDir = args[args.indexOf("--session-dir") + 1];
const sessionId = "sess-arp-" + Date.now();
fs.mkdirSync(sessionDir, { recursive: true });
fs.writeFileSync(path.join(sessionDir, sessionId + ".jsonl"), JSON.stringify({ type: "session", id: sessionId, cwd }) + "\\n");

const emit = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
emit({ type: "session", id: sessionId });
emit({ type: "agent_start" });
emit({ type: "turn_start" });

let payload;
if (mode === "fix-clean") {
  fs.appendFileSync(path.join(cwd, "app.ts"), "export const fixed = true;\\n");
  execFileSync("git", ["add", "app.ts"], { cwd });
  execFileSync("git", ["commit", "-m", "fix: address finding 101"], { cwd });
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
  payload = {
    schemaVersion: 1,
    stage,
    summary: "Fixed #101",
    findings: [{ id: 101, disposition: "fixed", fixSha: sha, changeSummary: "Added fixed export" }],
  };
} else if (mode === "needs-operator-single") {
  payload = {
    schemaVersion: 1,
    stage,
    summary: "Needs operator",
    findings: [{ id: 101, disposition: "needs-operator", reason: "Intentional API choice" }],
  };
} else if (mode === "needs-operator-mixed") {
  fs.appendFileSync(path.join(cwd, "app.ts"), "export const fixed = true;\\n");
  execFileSync("git", ["add", "app.ts"], { cwd });
  execFileSync("git", ["commit", "-m", "fix: address finding 101"], { cwd });
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
  payload = {
    schemaVersion: 1,
    stage,
    summary: "Fixed #101, #102 needs operator",
    findings: [
      { id: 101, disposition: "fixed", fixSha: sha, changeSummary: "Added fixed export" },
      { id: 102, disposition: "needs-operator", reason: "Requires product decision" },
    ],
  };
} else if (mode === "fix-range") {
  fs.appendFileSync(path.join(cwd, "app.ts"), "export const fixed = true;\\n");
  execFileSync("git", ["add", "app.ts"], { cwd });
  execFileSync("git", ["commit", "-m", "fix: touch app"], { cwd });
  payload = {
    schemaVersion: 1,
    stage,
    summary: "Bad fixSha",
    findings: [{ id: 101, disposition: "fixed", fixSha: outOfRangeSha, changeSummary: "Out of range commit" }],
  };
}

emit({
  type: "tool_execution_end",
  toolCallId: "tc-1",
  toolName: "submit_stage_handoff",
  isError: false,
  result: { content: [{ type: "text", text: "Submitted" }], details: { stage, payload } },
});
emit({ type: "turn_end" });
emit({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Done" }] } });
emit({ type: "agent_settled", aborted: false });
`,
    { mode: 0o755 },
  );

  const env: NodeJS.ProcessEnv = { ...process.env, PATH: `${binDir}:${process.env.PATH ?? ""}` };

  return {
    root,
    remoteDir,
    repoDir: fs.realpathSync(repoDir),
    dbPath,
    runsDir,
    profilePath,
    overrideFile,
    piBin,
    env,
    initialHead,
    mainSha,
    remoteHead: () => git(remoteDir, "rev-parse", "refs/heads/maruina/demo"),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

function makeArpCaller(
  firstHead: string,
  findingsOnFirstHead: Array<{ id: number; body: string }>,
  onGetStatus?: () => void,
) {
  const settledIds: number[] = [];
  const settledShas = new Map<number, string>();
  const call: ArpCaller = async (req) => {
    if (req.name === arpTool("get_status")) {
      onGetStatus?.();
      return {
        owner: "ddoghq",
        repo: "demo",
        pull_number: 9,
        head_sha: req.head,
        status: req.head === firstHead ? "REVIEW_STATUS_ISSUES_FOUND" : "REVIEW_STATUS_NO_ISSUES_FOUND",
      };
    }
    if (req.name === arpTool("get_findings")) {
      if (req.input.status === "all") {
        return {
          owner: "ddoghq",
          repo: "demo",
          pull_number: 9,
          scope: "pull_request",
          status_filter: "all",
          finding_count: findingsOnFirstHead.length,
          findings: findingsOnFirstHead.map((f) => ({
            finding_id: f.id,
            reviewed_sha: firstHead,
            status: settledShas.has(f.id) ? "addressed" : "open",
            settlement: settledShas.has(f.id)
              ? { resolution: "addressed", fix_commit_sha: settledShas.get(f.id) }
              : null,
          })),
        };
      }
      if (req.head === firstHead) {
        return {
          owner: "ddoghq",
          repo: "demo",
          pull_number: 9,
          reviewed_sha: firstHead,
          review_in_progress: false,
          finding_count: findingsOnFirstHead.length,
          findings: findingsOnFirstHead.map((f) => ({
            finding_id: f.id,
            reviewed_sha: firstHead,
            status: "open",
            settlement: null,
            file_path: "app.ts",
            start_line: 1,
            end_line: 2,
            body: f.body,
          })),
        };
      }
      return {
        owner: "ddoghq",
        repo: "demo",
        pull_number: 9,
        reviewed_sha: req.head,
        review_in_progress: false,
        finding_count: 0,
        findings: [],
      };
    }
    if (req.name === arpTool("resolve_finding")) {
      const id = Number(req.input.finding_id);
      const sha = String(req.input.fix_commit_sha);
      settledIds.push(id);
      settledShas.set(id, sha);
      return {
        finding: {
          finding_id: id,
          reviewed_sha: firstHead,
          status: "addressed",
          settlement: { resolution: "addressed", fix_commit_sha: sha },
        },
      };
    }
    throw new Error(`Unexpected ARP call: ${req.name}`);
  };
  return { call, settledIds, settledShas };
}

test("parseArpReviewArgs parses PR URL and --max-heads bounds", () => {
  assert.deepEqual(parseArpReviewArgs(""), { maxHeads: 5 });
  assert.deepEqual(parseArpReviewArgs("--max-heads 3"), { maxHeads: 3 });
  assert.deepEqual(
    parseArpReviewArgs("https://github.com/ddoghq/computecla/pull/12 --max-heads=8"),
    { maxHeads: 8, prUrl: "https://github.com/ddoghq/computecla/pull/12" },
  );
  assert.throws(() => parseArpReviewArgs("--max-heads 0"), /from 1 to 10/);
  assert.throws(() => parseArpReviewArgs("--max-heads 11"), /from 1 to 10/);
  assert.throws(() => parseArpReviewArgs("not-a-url"), /Use \/arp-review/);
});

test("partitionFindingFixes separates fixed and needs-operator entries and rejects missing/unknown IDs", () => {
  const open = [
    { id: 10, reviewedSha: SHA, filePath: "a.ts", startLine: 1, endLine: 2, body: "bug" },
    { id: 11, reviewedSha: SHA, filePath: "b.ts", startLine: 3, endLine: 4, body: "question" },
  ];
  const res = partitionFindingFixes(
    [
      { id: 10, disposition: "fixed", fixSha: SHA, changeSummary: "Fixed bug" },
      { id: 11, disposition: "needs-operator", reason: "Product decision" },
    ],
    open,
  );
  assert.equal(res.fixes.length, 1);
  assert.equal(res.needsOperator.length, 1);
  assert.throws(
    () => partitionFindingFixes([{ id: 10, disposition: "fixed", fixSha: SHA, changeSummary: "x" }], open),
    /Missing finding IDs.*11/,
  );
  assert.throws(
    () => partitionFindingFixes([{ id: 99, disposition: "needs-operator", reason: "x" }], open),
    /Unknown finding ID/,
  );
});

test("runArpReview fix-clean pushes fix commit, settles finding, confirms clean, and releases lock", async () => {
  const h = createArpHarness();
  const arp = makeArpCaller(h.initialHead, [{ id: 101, body: "Add fixed export" }]);
  try {
    await runArpReview({
      cwd: h.repoDir,
      dbPath: h.dbPath,
      runsDir: h.runsDir,
      model: MODEL,
      maxHeads: 5,
      profilePath: h.profilePath,
      reviewClock: { now: () => 0, sleep: async () => {} },
      arpCall: arp.call,
      executable: process.execPath,
      prefix: [h.piBin],
      env: { ...h.env, ARP_STUB_MODE: "fix-clean" },
      signal: AbortSignal.timeout(20_000),
      confirm: async () => true,
      onEvent: () => {},
    });

    const newHead = git(h.repoDir, "rev-parse", "HEAD");
    assert.notEqual(newHead, h.initialHead);
    assert.equal(h.remoteHead(), newHead);
    assert.deepEqual(arp.settledIds, [101]);
    assert.equal(arp.settledShas.get(101), newHead);

    const store = new StageStore(h.dbPath);
    assert.equal(store.getLock(h.repoDir), undefined);
    store.close();
  } finally {
    h.cleanup();
  }
});

test("runArpReview needs-operator-single stops without pushing or settling", async () => {
  const h = createArpHarness();
  const arp = makeArpCaller(h.initialHead, [{ id: 101, body: "Review API" }]);
  try {
    await assert.rejects(
      () =>
        runArpReview({
          cwd: h.repoDir,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          model: MODEL,
          maxHeads: 5,
          profilePath: h.profilePath,
          reviewClock: { now: () => 0, sleep: async () => {} },
          arpCall: arp.call,
          executable: process.execPath,
          prefix: [h.piBin],
          env: { ...h.env, ARP_STUB_MODE: "needs-operator-single" },
          signal: AbortSignal.timeout(20_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      (err: unknown) => err instanceof ArpOperatorError && err.detail.includes("#101: Intentional API choice"),
    );
    assert.equal(h.remoteHead(), h.initialHead);
    assert.deepEqual(arp.settledIds, []);
  } finally {
    h.cleanup();
  }
});

test("runArpReview needs-operator-mixed stops without pushing or settling even if one finding was fixed locally", async () => {
  const h = createArpHarness();
  const arp = makeArpCaller(h.initialHead, [
    { id: 101, body: "Fixable" },
    { id: 102, body: "Needs decision" },
  ]);
  try {
    await assert.rejects(
      () =>
        runArpReview({
          cwd: h.repoDir,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          model: MODEL,
          maxHeads: 5,
          profilePath: h.profilePath,
          reviewClock: { now: () => 0, sleep: async () => {} },
          arpCall: arp.call,
          executable: process.execPath,
          prefix: [h.piBin],
          env: { ...h.env, ARP_STUB_MODE: "needs-operator-mixed" },
          signal: AbortSignal.timeout(20_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      (err: unknown) => err instanceof ArpOperatorError && err.detail.includes("#102: Requires product decision"),
    );
    assert.equal(h.remoteHead(), h.initialHead);
    assert.deepEqual(arp.settledIds, []);
  } finally {
    h.cleanup();
  }
});

test("runArpReview fix-range rejects fixSha outside prev..candidate without pushing", async () => {
  const h = createArpHarness();
  const arp = makeArpCaller(h.initialHead, [{ id: 101, body: "Fixable" }]);
  try {
    await assert.rejects(
      () =>
        runArpReview({
          cwd: h.repoDir,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          model: MODEL,
          maxHeads: 5,
          profilePath: h.profilePath,
          reviewClock: { now: () => 0, sleep: async () => {} },
          arpCall: arp.call,
          executable: process.execPath,
          prefix: [h.piBin],
          env: { ...h.env, ARP_STUB_MODE: "fix-range", ARP_BAD_SHA: h.mainSha },
          signal: AbortSignal.timeout(20_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /outside the fix range/,
    );
    assert.equal(h.remoteHead(), h.initialHead);
    assert.deepEqual(arp.settledIds, []);
  } finally {
    h.cleanup();
  }
});

test("runArpReview max-heads-cap stops at head limit without running fix or pushing", async () => {
  const h = createArpHarness();
  const arp = makeArpCaller(h.initialHead, [{ id: 101, body: "Open finding" }]);
  try {
    await assert.rejects(
      () =>
        runArpReview({
          cwd: h.repoDir,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          model: MODEL,
          maxHeads: 1,
          profilePath: h.profilePath,
          reviewClock: { now: () => 0, sleep: async () => {} },
          arpCall: arp.call,
          executable: process.execPath,
          prefix: [h.piBin],
          env: h.env,
          signal: AbortSignal.timeout(20_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /head 1 of 1: head limit reached/,
    );
    assert.equal(h.remoteHead(), h.initialHead);
    assert.deepEqual(arp.settledIds, []);
  } finally {
    h.cleanup();
  }
});

test("runArpReview declined confirmation and changed PR head cause no remote write and release lock", async () => {
  const h = createArpHarness();
  const arp = makeArpCaller(h.initialHead, [{ id: 101, body: "Fixable" }]);
  try {
    // 1. Declined confirmation (release-success: no remote write, lock released)
    await assert.rejects(
      () =>
        runArpReview({
          cwd: h.repoDir,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          model: MODEL,
          maxHeads: 5,
          profilePath: h.profilePath,
          reviewClock: { now: () => 0, sleep: async () => {} },
          arpCall: arp.call,
          executable: process.execPath,
          prefix: [h.piBin],
          env: h.env,
          signal: AbortSignal.timeout(20_000),
          confirm: async () => false,
          onEvent: () => {},
        }),
      /ARP review declined/,
    );
    assert.equal(h.remoteHead(), h.initialHead);
    const store1 = new StageStore(h.dbPath);
    assert.equal(store1.getLock(h.repoDir), undefined);
    store1.close();

    // 2. Changed PR head mid-review (release-blocked: stops before fix/push, lock released)
    const arpWithDrift = makeArpCaller(h.initialHead, [{ id: 101, body: "Fixable" }], () => {
      fs.writeFileSync(h.overrideFile, "e".repeat(40));
    });
    await assert.rejects(
      () =>
        runArpReview({
          cwd: h.repoDir,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          model: MODEL,
          maxHeads: 5,
          profilePath: h.profilePath,
          reviewClock: { now: () => 0, sleep: async () => {} },
          arpCall: arpWithDrift.call,
          executable: process.execPath,
          prefix: [h.piBin],
          env: h.env,
          signal: AbortSignal.timeout(20_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /PR head changed/,
    );
    assert.equal(h.remoteHead(), h.initialHead);
    assert.deepEqual(arpWithDrift.settledIds, []);
    const store2 = new StageStore(h.dbPath);
    assert.equal(store2.getLock(h.repoDir), undefined);
    store2.close();
  } finally {
    h.cleanup();
  }
});
