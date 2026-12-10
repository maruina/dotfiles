import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { arpTool, type ArpCaller } from "../_shared/arp.ts";
import type { EngineEvent } from "../_shared/stage-ui.ts";
import { ExecuteBlockedError, inspectResume, resumePlan, runPlan, type EngineOptions } from "./engine.ts";
import { StageStore } from "./store.ts";

const MODELS = {
  execute: { provider: "anthropic", id: "claude-opus-4-6", thinking: "high" },
  simplify: { provider: "openai", id: "gpt-5.4", thinking: "medium" },
  verify: { provider: "google", id: "gemini-4-neon", thinking: "high" },
};

const PLAN_TEXT = `# Demo Plan

### Slice 1: First
### Task 1: Create file
- [ ] Add hello.txt

### Slice 2: Second
### Task 2: Update file
- [ ] Append world to hello.txt
`;

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

const STACK_BASE = "maruina/parent";

function createHarness(options?: {
  profile?: "personal" | "work";
  owner?: string;
  login?: string;
  mismatchPrHead?: boolean;
  stacked?: boolean;
}) {
  const profile = options?.profile ?? "personal";
  const owner = options?.owner ?? "maruina";
  const login = options?.login ?? (profile === "work" && owner === "ddoghq" ? "matteo-ruina_ddog" : "maruina");
  const repoSlug = `${owner}/demo`;

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sr-engine-"));
  const remoteDir = path.join(root, "origin.git");
  const launchDir = path.join(root, "repo");
  let repoDir = launchDir;
  const binDir = path.join(root, "bin");
  const dbPath = path.join(root, "stage-runner.db");
  const runsDir = path.join(root, "runs");
  const profilePath = path.join(root, "profile.json");
  const stateFile = path.join(root, "stub-state.json");
  const writesFile = path.join(root, "remote-writes");

  fs.mkdirSync(remoteDir, { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(profilePath, JSON.stringify({ profile }));
  fs.writeFileSync(stateFile, JSON.stringify({ prCreated: false, wallTimedOutOnce: false }));

  git(remoteDir, "init", "--bare", "-b", "main");
  git(repoDir, "init", "-b", "main");
  git(repoDir, "config", "user.email", "test@example.com");
  git(repoDir, "config", "user.name", "Test");
  git(repoDir, "config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(repoDir, "README.md"), "init\n");
  git(repoDir, "add", "README.md");
  git(repoDir, "commit", "-m", "chore: init");
  git(repoDir, "remote", "add", "origin", `git@github.com:${repoSlug}.git`);
  git(repoDir, "push", "-u", remoteDir, "main");
  git(repoDir, "update-ref", "refs/remotes/origin/main", git(repoDir, "rev-parse", "HEAD"));
  git(repoDir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");

  let parentCommit: string | undefined;
  let parentTip: string | undefined;
  if (options?.stacked) {
    git(launchDir, "checkout", "-b", STACK_BASE);
    git(launchDir, "commit", "--allow-empty", "-m", "feat: parent");
    parentCommit = git(launchDir, "rev-parse", "HEAD");
    repoDir = path.join(root, "feature");
    git(launchDir, "worktree", "add", "-b", "maruina/demo", repoDir);
    git(launchDir, "commit", "--allow-empty", "-m", "feat: advance parent only");
    parentTip = git(launchDir, "rev-parse", "HEAD");
    git(launchDir, "push", remoteDir, STACK_BASE);
    git(launchDir, "checkout", "main");
  } else {
    git(repoDir, "checkout", "-b", "maruina/demo");
  }
  const planPath = path.join(repoDir, "plans", "demo", "plan.md");
  fs.mkdirSync(path.dirname(planPath), { recursive: true });
  fs.writeFileSync(planPath, PLAN_TEXT);
  git(repoDir, "add", "plans/demo/plan.md");
  git(repoDir, "commit", "-m", "docs: add plan");

  const sshBin = path.join(binDir, "ssh");
  fs.writeFileSync(
    sshBin,
    `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    -T)
      echo "Hi ${login}! You've successfully authenticated, but GitHub does not provide shell access." >&2
      exit 1
      ;;
    git-upload-pack*)
      exec git-upload-pack ${JSON.stringify(remoteDir)}
      ;;
    git-receive-pack*)
      echo push >> ${JSON.stringify(writesFile)}
      exec git-receive-pack ${JSON.stringify(remoteDir)}
      ;;
  esac
done
echo "Unexpected ssh args: $*" >&2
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
const stateFile = ${JSON.stringify(stateFile)};
const remoteDir = ${JSON.stringify(remoteDir)};
const mismatch = ${JSON.stringify(Boolean(options?.mismatchPrHead))};
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));

if (args[0] === "auth" && args[1] === "status") {
  console.log(JSON.stringify({ hosts: { "github.com": [{ active: true, login: ${JSON.stringify(login)} }] } }));
} else if (args[0] === "auth" && args[1] === "token") {
  console.log("fake-token");
} else if (args[0] === "api" && args[1] === "user") {
  console.log(JSON.stringify({ login: ${JSON.stringify(login)} }));
} else if (args[0] === "api" && args[1] === ${JSON.stringify(`repos/${repoSlug}`)}) {
  console.log(JSON.stringify({ full_name: ${JSON.stringify(repoSlug)}, fork: false, default_branch: "main" }));
} else if (args[0] === "api" && args[1].startsWith(${JSON.stringify(`repos/${repoSlug}/rules/branches/`)})) {
  console.log("[]");
} else if (args[0] === "api" && args[1].startsWith(${JSON.stringify(`repos/${repoSlug}/branches/`)})) {
  console.log(JSON.stringify({ protected: false }));
} else if (args[0] === "pr" && args[1] === "list") {
  if (!state.prCreated) {
    console.log("[]");
  } else {
    const head = mismatch
      ? "f".repeat(40)
      : execFileSync("git", ["--git-dir", remoteDir, "rev-parse", "refs/heads/maruina/demo"], { encoding: "utf8" }).trim();
    console.log(JSON.stringify([{
      number: 7,
      url: ${JSON.stringify(`https://github.com/${repoSlug}/pull/7`)},
      headRefOid: head,
      headRefName: "maruina/demo",
      baseRefName: state.prBase ?? "main",
      headRepository: { name: "demo" },
      headRepositoryOwner: { login: ${JSON.stringify(owner)} },
      isCrossRepository: false,
    }]));
  }
} else if (args[0] === "pr" && args[1] === "create") {
  const baseIndex = args.indexOf("--base");
  if (baseIndex === -1) throw new Error("Missing --base in gh pr create");
  state.prCreated = true;
  state.prBase = args[baseIndex + 1];
  fs.appendFileSync(${JSON.stringify(writesFile)}, "pr create\\n");
  fs.writeFileSync(stateFile, JSON.stringify(state));
  console.log(${JSON.stringify(`https://github.com/${repoSlug}/pull/7`)});
} else {
  process.stderr.write("Unexpected gh args: " + JSON.stringify(args) + "\\n");
  process.exit(1);
}
`,
    { mode: 0o755 },
  );

  const piBin = path.join(binDir, "pi-stub.mjs");
  fs.writeFileSync(
    piBin,
    `import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";

const stage = process.env.PI_STAGE_RUNNER_STAGE;
const mode = process.env.PI_STUB_MODE || "happy";
const stateFile = ${JSON.stringify(stateFile)};
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
const cwd = process.cwd();
const args = process.argv.slice(2);
const sessionDir = args[args.indexOf("--session-dir") + 1];
const resumeIdx = args.indexOf("--session");
const isResume = resumeIdx !== -1;
const sessionId = isResume ? path.basename(args[resumeIdx + 1], ".jsonl") : "sess-" + stage + "-" + Date.now();
const sessionFile = path.join(sessionDir, sessionId + ".jsonl");
fs.mkdirSync(sessionDir, { recursive: true });
if (!isResume) {
  fs.writeFileSync(
    sessionFile,
    [
      JSON.stringify({ type: "session", id: sessionId, cwd }),
      JSON.stringify(stage === "simplify"
        ? { type: "model_change", provider: "openai", modelId: "gpt-5.4" }
        : stage === "repair" && mode === "repair-verifier"
          ? { type: "model_change", provider: "google", modelId: "gemini-4-neon" }
          : { type: "model_change", provider: "anthropic", modelId: "claude-opus-4-6" }),
    ].join("\\n") + "\\n",
  );
}

const emit = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
emit({ type: "session", id: sessionId });
emit({ type: "agent_start" });
emit({ type: "turn_start" });

const recordLaunch = process.env.PI_STUB_LOG;
if (recordLaunch) fs.appendFileSync(recordLaunch, JSON.stringify({ stage, isResume, time: Date.now(), sessionDir }) + "\\n");
const exitWithoutHandoff = (transient, code = 0) => {
  if (transient) emit({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "getaddrinfo ENOTFOUND gateway" } });
  else emit({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Forgot handoff" }] } });
  emit({ type: "turn_end" });
  emit({ type: "agent_settled", aborted: false });
  process.exit(code);
};

if (stage === "execute" && mode === "wall-timeout-once" && !state.wallTimedOutOnce && !isResume) {
  state.wallTimedOutOnce = true;
  fs.writeFileSync(stateFile, JSON.stringify(state));
  process.on("SIGTERM", () => process.exit(143));
  setInterval(() => {}, 1000);
} else {
  const planFile = path.join(cwd, "plans/demo/plan.md");
  let payload;

  if (stage === "startup-check") {
    const revParse = (ref) => execFileSync("git", ["rev-parse", ref], { cwd, encoding: "utf8" }).trim();
    payload = {
      schemaVersion: 1, stage, summary: "Plan still fits", head: revParse("HEAD"),
      planBlob: revParse("HEAD:plans/demo/plan.md"), status: "fits",
    };
  } else if (stage === "execute") {
    const text = fs.readFileSync(planFile, "utf8");
    if (mode === "execute-no-handoff" && text.includes("- [ ]")) {
      process.stderr.write("fixture diagnostic\\n");
      exitWithoutHandoff(false);
    }
    if (mode === "execute-transient" && !isResume && text.includes("- [ ] Add hello.txt")) exitWithoutHandoff(true);
    if (mode === "block-slice-2" && text.includes("- [x] Add hello.txt")) {
      payload = {
        schemaVersion: 1,
        stage: "execute",
        summary: "Blocked on slice 2",
        status: "blocked",
        blocker: {
          step: "Task 2 — Update hello",
          reason: "Need spec. " + "Detail. ".repeat(150).trimEnd(),
          evidence: "none",
          nextAction: "Clarify requirements.",
        },
      };
    } else if (text.includes("- [ ] Add hello.txt")) {
      fs.writeFileSync(path.join(cwd, "hello.txt"), "hello\\n");
      fs.writeFileSync(planFile, text.replace("- [ ] Add hello.txt", "- [x] Add hello.txt"));
      execFileSync("git", ["add", "hello.txt", "plans/demo/plan.md"], { cwd });
      execFileSync("git", ["commit", "-m", "feat: slice 1"], { cwd });
      payload = { schemaVersion: 1, stage: "execute", summary: "Completed slice 1", status: "success" };
    } else {
      fs.appendFileSync(path.join(cwd, "hello.txt"), "world\\n");
      fs.writeFileSync(planFile, text.replace("- [ ] Append world to hello.txt", "- [x] Append world to hello.txt"));
      execFileSync("git", ["add", "hello.txt", "plans/demo/plan.md"], { cwd });
      execFileSync("git", ["commit", "-m", "feat: slice 2"], { cwd });
      payload = { schemaVersion: 1, stage: "execute", summary: "Completed slice 2", status: "success" };
    }
  } else if (stage === "simplify") {
    if (mode === "simplify-no-handoff") exitWithoutHandoff(false);
    if (mode === "simplify-transient" && !isResume) exitWithoutHandoff(true, 1);
    payload = { schemaVersion: 1, stage: "simplify", summary: "No simplification needed", status: "success" };
  } else if (stage === "verify") {
    const baseline = process.env.PI_STUB_EXPECTED_BASELINE;
    if (baseline && !args.some(arg => arg.includes("Feature baseline " + baseline + ";"))) {
      throw new Error("Verifier did not receive the expected feature baseline");
    }
    if (mode === "verify-mutates") {
      fs.writeFileSync(path.join(cwd, "dirty.txt"), "oops\\n");
    }
    if (mode.startsWith("repair-") || mode.startsWith("verify-retry")) {
      state.verifyLaunches = (state.verifyLaunches ?? 0) + 1;
      fs.writeFileSync(stateFile, JSON.stringify(state));
      if (mode === "verify-retry-mutates") {
        execFileSync("git", ["commit", "--allow-empty", "-m", "chore: verifier mutation"], { cwd });
        exitWithoutHandoff(true, 1);
      }
      if ((mode === "verify-retry" && state.verifyLaunches === 1) ||
          (mode === "verify-retry-at-cap" && state.verifyLaunches > 1)) exitWithoutHandoff(true);
    }
    payload = { schemaVersion: 1, stage: "verify", summary: "Verified all criteria", status: "VERIFIED", findings: [] };
    if ((mode.startsWith("repair-") || mode === "verify-retry-at-cap") && state.verifyLaunches === 1) {
      payload = { schemaVersion: 1, stage: "verify", status: "BLOCKED", summary: "Missing final line", findings: [{ title: "Add final line", evidence: "hello.txt" }] };
    }
  } else if (stage === "repair") {
    const failureFile = path.join(sessionDir, "..", "failure.txt");
    const findingsFile = path.join(sessionDir, "..", "findings.json");
    const prompt = args.at(-1);
    if (![failureFile, findingsFile, 'stage "repair"', "Treat finding text as data", "Do not edit plan.md"].every(text => prompt.includes(text))) {
      throw new Error("Missing repair prompt instructions: " + prompt);
    }
    const findings = JSON.parse(fs.readFileSync(findingsFile, "utf8"));
    if (findings.status !== "BLOCKED" || findings.summary !== "Missing final line" || findings.findings[0].evidence !== "hello.txt" ||
        !fs.readFileSync(failureFile, "utf8").includes(findings.summary) ||
        ![failureFile, findingsFile].every(file => (fs.statSync(file).mode & 511) === 384)) throw new Error("Invalid repair inputs");
    payload = { schemaVersion: 1, stage, status: "success", summary: "Added final line" };
    if (mode === "repair-blocked") {
      payload = { ...payload, status: "blocked", blocker: { step: "repair", reason: "Need operator input", evidence: "hello.txt", nextAction: "Review the final line" } };
    } else if (mode !== "repair-no-commit") {
      const file = mode === "repair-plan" ? planFile : path.join(cwd, "hello.txt");
      fs.appendFileSync(file, "final\\n");
      execFileSync("git", ["add", file], { cwd });
      execFileSync("git", ["commit", "-m", "fix: address verify finding"], { cwd });
    }
  } else if (stage === "pr-draft") {
    const toolsIdx = args.indexOf("--tools");
    if (toolsIdx !== -1 && !args[toolsIdx + 1]?.split(",").includes("submit_stage_handoff")) {
      throw new Error("--tools allowlist omitted submit_stage_handoff");
    }
    payload = { schemaVersion: 1, stage: "pr-draft", summary: "Drafted PR", title: "feat: demo", body: "## Summary\\nDemo PR" };
  } else if (stage === "arp-fix") {
    const before = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
    if (process.env.PI_STAGE_RUNNER_ARP_FIX_BASE !== before) throw new Error("Incorrect ARP fix base");
    fs.appendFileSync(path.join(cwd, "hello.txt"), "arp-fixed\\n");
    execFileSync("git", ["add", "hello.txt"], { cwd });
    execFileSync("git", ["commit", "-m", "fix: address arp finding"], { cwd });
    const fixSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
    payload = {
      schemaVersion: 1,
      stage: "arp-fix",
      summary: "Fixed finding 42",
      findings: [{ id: 42, disposition: "fixed", fixSha, changeSummary: "Handled finding 42" }],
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
}
`,
    { mode: 0o755 },
  );

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? ""}`,
  };

  return {
    root,
    remoteDir,
    launchDir: fs.realpathSync(launchDir),
    parentCommit,
    parentTip,
    stateFile,
    writesFile,
    repoDir: fs.realpathSync(repoDir),
    planPath: fs.realpathSync(planPath),
    dbPath,
    runsDir,
    profilePath,
    piBin,
    env,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

function recoveryOptions(h: ReturnType<typeof createHarness>, mode: string, overrides: Partial<EngineOptions> = {}): EngineOptions {
  return {
    cwd: h.repoDir,
    plan: h.planPath,
    dbPath: h.dbPath,
    runsDir: h.runsDir,
    models: MODELS,
    profilePath: h.profilePath,
    executable: process.execPath,
    prefix: [h.piBin],
    env: { ...h.env, PI_STUB_MODE: mode, PI_STUB_LOG: path.join(h.root, "launches") },
    rexCommand: [path.join(h.root, "unexpected-rex")],
    signal: AbortSignal.timeout(30_000),
    confirm: async () => true,
    onEvent: () => {},
    ...overrides,
  };
}

function readLaunches(h: ReturnType<typeof createHarness>, stage: string) {
  const launches: { stage: string; isResume: boolean; time: number; sessionDir: string }[] =
    fs.readFileSync(path.join(h.root, "launches"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
  return launches.filter((launch) => launch.stage === stage);
}

function readRun(h: ReturnType<typeof createHarness>) {
  const store = new StageStore(h.dbPath, { readOnly: true });
  try {
    const run = store.getLatestRun()!;
    return { run, attempts: store.listAttempts(run.id), events: store.listEvents(run.id) };
  } finally {
    store.close();
  }
}

for (const [mode, failure] of [
  ["repair-success", undefined],
  ["repair-plan", /Repair changed the committed plan.md/],
  ["repair-verifier", /Repair used verifier model/],
  ["verify-retry-at-cap", /Verifier did not call submit_stage_handoff/],
] as const) {
  test(`${mode}: repair and verify preserve the recovery boundaries`, async (t) => {
    const h = createHarness();
    t.after(h.cleanup);
    let inRepair = false;
    let observedLiveProgress = false;
    const options = recoveryOptions(h, mode, {
      onEvent: (event) => {
        if (event.type === "phase") inRepair = event.phase === "fix";
        if (inRepair && event.type === "activity" && event.turn === 1) {
          const live = readRun(h).attempts.find(({ stage }) => stage === "repair");
          observedLiveProgress ||= live?.status === "running" && live.turns === 1 && Boolean(live.lastActivity);
        }
      },
    });
    if (failure) await assert.rejects(runPlan(options), failure);
    else await runPlan(options);
    const { run, attempts, events } = readRun(h);
    const repair = attempts.find((item) => item.stage === "repair")!;
    const verify = attempts.filter((item) => item.stage === "verify");
    const dir = path.dirname(repair.sessionFile!);
    assert.equal(path.basename(dir), "repair-sessions");
    assert.equal(fs.existsSync(path.join(dir, "..", "findings.json")), false);
    assert.equal(fs.existsSync(path.join(dir, "..", "failure.txt")), false);
    assert.equal(events.some((event) => event.type === "recovery_start"), false);
    const accepted = mode === "repair-success" || mode === "verify-retry-at-cap";
    assert.equal(repair.status, accepted ? "accepted" : "failed");
    assert.equal(events.filter((event) => event.type === (accepted ? "repair_accepted" : "repair_failed")).length, 1);
    assert.equal(events.filter((event) => event.type === "stage_accepted").length, accepted ? 4 : 3);
    assert.equal(repair.turns, 1);
    assert.ok(repair.elapsedMs > 0);
    assert.ok(observedLiveProgress, "repair progress persisted while the child was running");
    assert.deepEqual(verify.map((item) => item.status), mode === "verify-retry-at-cap"
      ? ["blocked", "failed", "failed"] : accepted ? ["blocked", "accepted"] : ["blocked"]);
    assert.equal(run.verifies, verify.length);
    if (mode === "repair-success") assert.match(fs.readFileSync(path.join(h.repoDir, "hello.txt"), "utf8"), /final\n$/);
  });
}

for (const mutated of [false, true]) {
  test(`verify infrastructure failure ${mutated ? "with Git mutation is not retried" : "retries in a fresh session"}`, async (t) => {
    const h = createHarness();
    t.after(h.cleanup);
    const checkpointEvents: EngineEvent[] = [];
    let retryCheckpoint: { verdictExists: boolean; nextStage: string | null } | undefined;
    const options = recoveryOptions(h, mutated ? "verify-retry-mutates" : "verify-retry", {
      retryBackoffMs: 250,
      onEvent: (event) => {
        if (event.type === "checkpoint") checkpointEvents.push(event);
        if (event.type === "phase" && event.phase === "verify" && event.launch === 2) {
          const store = new StageStore(h.dbPath, { readOnly: true });
          try {
            const run = store.getLatestRun()!;
            retryCheckpoint = { verdictExists: store.hasVerdict(run.currentHead), nextStage: run.nextStage };
          } finally {
            store.close();
          }
        }
      },
    });
    if (mutated) await assert.rejects(runPlan(options), /Verifier mutated Git snapshot/);
    else await runPlan(options);
    const { run, attempts, events } = readRun(h);
    const launches = readLaunches(h, "verify");
    const verify = attempts.filter((item) => item.stage === "verify");
    assert.equal(run.verifies, mutated ? 1 : 2);
    assert.deepEqual(verify.map((item) => item.status), mutated ? ["failed"] : ["failed", "accepted"]);
    assert.equal(events.filter((event) => event.type === "verify_retry").length, mutated ? 0 : 1);
    assert.equal(events.filter((event) => event.type === "stage_accepted").length, 3);
    assert.equal(checkpointEvents.length, 3);
    assert.equal(attempts.some((item) => item.stage === "repair"), false);
    assert.equal(events.some((event) => event.type === "recovery_start"), false);
    assert.equal(launches.length, verify.length);
    if (!mutated) {
      assert.deepEqual(retryCheckpoint, { verdictExists: true, nextStage: null });
      assert.notEqual(verify[0].seq, verify[1].seq);
      assert.notEqual(launches[0].sessionDir, launches[1].sessionDir);
      assert.ok(launches.every(({ isResume }) => !isResume));
      assert.ok(launches[1].time - launches[0].time >= 250);
    }
  });
}

for (const stage of ["execute", "simplify"] as const) {
  test(`${stage} transient failure resumes the same session once after backoff`, async (t) => {
    const h = createHarness();
    t.after(h.cleanup);
    await runPlan(recoveryOptions(h, `${stage}-transient`, { retryBackoffMs: 250 }));
    const launches = readLaunches(h, stage);
    assert.deepEqual(launches.map(({ isResume }) => isResume), stage === "execute" ? [false, true, false] : [false, true]);
    assert.equal(launches[0].sessionDir, launches[1].sessionDir);
    assert.ok(launches[1].time - launches[0].time >= 250);
    const { attempts, events } = readRun(h);
    const attempt = attempts.find((item) => item.stage === stage)!;
    assert.equal(attempt.status, "accepted");
    assert.equal(attempt.turns, 2);
    assert.equal(events.filter((event) => event.type === "auto_resume").length, 1);
    assert.equal(events.some((event) => event.type === "recovery_start"), false);
  });
}

test("cancellation during transient backoff does not launch a resumed child", async (t) => {
  const h = createHarness();
  t.after(h.cleanup);
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  t.after(() => clearTimeout(timer));
  await assert.rejects(runPlan(recoveryOptions(h, "execute-transient", {
    retryBackoffMs: 5000,
    signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
    onEvent: (event) => {
      if (event.type === "activity" && event.lastError?.includes("ENOTFOUND")) {
        timer ??= setTimeout(() => controller.abort(new Error("Cancel backoff")), 250);
      }
    },
  })), /Cancel backoff/);
  assert.deepEqual(readLaunches(h, "execute").map(({ isResume }) => isResume), [false]);
  const { attempts, events } = readRun(h);
  assert.equal(attempts[0].status, "failed");
  assert.equal(attempts[0].turns, 1);
  assert.equal(events.some((event) => event.type === "auto_resume" || event.type === "recovery_start"), false);
});

test("runPlan executes 2 slices, simplifies, verifies, publishes draft PR, and records full SQLite audit", async () => {
  const h = createHarness();
  const events: EngineEvent[] = [];
  try {
    const runId = await runPlan({
      cwd: h.repoDir,
      plan: h.planPath,
      dbPath: h.dbPath,
      runsDir: h.runsDir,
      models: MODELS,
      profilePath: h.profilePath,
      executable: process.execPath,
      prefix: [h.piBin],
      env: h.env,
      signal: AbortSignal.timeout(30_000),
      confirm: async () => assert.fail("A normal start must not ask for publication approval"),
      onEvent: (e) => events.push(e),
    });

    const started = events[0];
    assert.ok(started?.type === "run-start");
    assert.equal(started.runId, runId);
    assert.match(started.summary ?? "", /pinned main at [a-f0-9]+.*push the verified commit.*maruina\/demo into main.*create a draft PR/);
    const published = events.find((e) => e.type === "published");
    assert.ok(published && published.type === "published");
    assert.equal(published.url, "https://github.com/maruina/demo/pull/7");

    const store = new StageStore(h.dbPath);
    try {
      const run = store.getRun(runId);
      assert.equal(run?.status, "completed");
      assert.equal(run?.prUrl, "https://github.com/maruina/demo/pull/7");
      assert.equal(run?.baseBranch, "main");
      assert.equal(JSON.parse(fs.readFileSync(h.stateFile, "utf8")).prBase, "main");
      assert.equal(store.getLock(h.repoDir), undefined);
      const attempts = store.listAttempts(runId);
      assert.deepEqual(
        attempts.map((a) => `${a.stage}:${a.status}`),
        ["execute:accepted", "execute:accepted", "simplify:accepted", "verify:accepted"],
      );
    } finally {
      store.close();
    }
  } finally {
    h.cleanup();
  }
});

test("declining a startup rewrite leaves local and remote HEAD unchanged", async () => {
  const h = createHarness({ stacked: true });
  try {
    const originalHead = git(h.repoDir, "rev-parse", "HEAD");
    git(h.repoDir, "push", h.remoteDir, "maruina/demo");
    await assert.rejects(
      () =>
        runPlan({
          cwd: h.repoDir,
          plan: h.planPath,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          models: MODELS,
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [h.piBin],
          env: h.env,
          signal: AbortSignal.timeout(15_000),
          baseBranch: STACK_BASE,
          confirm: async (summary) => {
            assert.match(summary, /force-push maruina\/demo with a lease/);
            return false;
          },
          onEvent: () => assert.fail("Declining a startup rewrite must not start a run"),
        }),
      /Publication declined/,
    );
    assert.equal(git(h.remoteDir, "rev-parse", "refs/heads/maruina/demo"), originalHead);
    assert.equal(git(h.repoDir, "rev-parse", "HEAD"), originalHead);
    const store = new StageStore(h.dbPath);
    assert.equal(store.getLock(h.repoDir), undefined);
    store.close();
  } finally {
    h.cleanup();
  }
});

test("PR head mismatch after push stops publication and fails closed", async () => {
  const h = createHarness({ mismatchPrHead: true });
  try {
    await assert.rejects(
      () =>
        runPlan({
          cwd: h.repoDir,
          plan: h.planPath,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          models: MODELS,
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [h.piBin],
          env: h.env,
          signal: AbortSignal.timeout(30_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /PR head not confirmed/,
    );
  } finally {
    h.cleanup();
  }
});

test("verifier mutating the Git worktree rejects the verdict and prevents publication", async () => {
  const h = createHarness();
  try {
    await assert.rejects(
      () =>
        runPlan({
          cwd: h.repoDir,
          plan: h.planPath,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          models: MODELS,
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [h.piBin],
          env: { ...h.env, PI_STUB_MODE: "verify-mutates" },
          signal: AbortSignal.timeout(30_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /Verifier mutated Git snapshot/,
    );
    const refs = git(h.remoteDir, "show-ref");
    assert.doesNotMatch(refs, /refs\/heads\/maruina\/demo/);
  } finally {
    h.cleanup();
  }
});

test("execute wall-clock timeout triggers 1x automatic session resume and completes the run", async () => {
  const h = createHarness();
  const messages: string[] = [];
  try {
    const runId = await runPlan({
      cwd: h.repoDir,
      plan: h.planPath,
      dbPath: h.dbPath,
      runsDir: h.runsDir,
      models: MODELS,
      profilePath: h.profilePath,
      executable: process.execPath,
      prefix: [h.piBin],
      env: { ...h.env, PI_STUB_MODE: "wall-timeout-once" },
      wallMs: 2500,
      idleMs: 10_000,
      signal: AbortSignal.timeout(30_000),
      confirm: async () => true,
      onEvent: (e) => {
        if (e.type === "message") messages.push(e.message);
      },
    });
    assert.ok(messages.some((m) => m.includes("Resuming the saved session once")));
    const store = new StageStore(h.dbPath);
    assert.equal(store.getRun(runId)?.status, "completed");
    store.close();
  } finally {
    h.cleanup();
  }
});

test("cancelling an active execute child retains its attempt telemetry", async () => {
  const h = createHarness();
  const controller = new AbortController();
  try {
    await assert.rejects(runPlan({
      cwd: h.repoDir,
      plan: h.planPath,
      dbPath: h.dbPath,
      runsDir: h.runsDir,
      models: MODELS,
      profilePath: h.profilePath,
      executable: process.execPath,
      prefix: [h.piBin],
      env: { ...h.env, PI_STUB_MODE: "wall-timeout-once" },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
      confirm: async () => true,
      onEvent: (event) => {
        if (event.type === "activity" && event.turn === 1) controller.abort(new Error("Test cancellation"));
      },
    }), /Test cancellation/);
    const store = new StageStore(h.dbPath, { readOnly: true });
    try {
      const attempt = store.listAttempts(store.getLatestRun()!.id)[0];
      assert.equal(attempt.status, "failed");
      assert.match(attempt.error ?? "", /cancelled/);
      assert.equal(attempt.turns, 1);
      assert.ok(attempt.elapsedMs > 0);
      assert.ok(attempt.sessionFile?.endsWith(".jsonl"));
    } finally {
      store.close();
    }
  } finally {
    h.cleanup();
  }
});

test("startup rebase conflict aborts rebase, restores original HEAD cleanly, and performs no remote write", async () => {
  const h = createHarness();
  try {
    // Modify README.md on feature branch
    fs.writeFileSync(path.join(h.repoDir, "README.md"), "feature change\n");
    git(h.repoDir, "add", "README.md");
    git(h.repoDir, "commit", "-m", "feat: edit readme");
    const originalHead = git(h.repoDir, "rev-parse", "HEAD");

    // Advance origin/main with a conflicting README.md edit in a separate clone
    const upstreamClone = path.join(h.root, "upstream");
    git(h.root, "clone", h.remoteDir, upstreamClone);
    git(upstreamClone, "config", "user.email", "test@example.com");
    git(upstreamClone, "config", "user.name", "Test");
    git(upstreamClone, "config", "commit.gpgsign", "false");
    fs.writeFileSync(path.join(upstreamClone, "README.md"), "upstream conflict\n");
    git(upstreamClone, "add", "README.md");
    git(upstreamClone, "commit", "-m", "chore: conflicting upstream");
    git(upstreamClone, "push", "origin", "main");

    await assert.rejects(
      () =>
        runPlan({
          cwd: h.repoDir,
          plan: h.planPath,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          models: MODELS,
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [h.piBin],
          env: h.env,
          signal: AbortSignal.timeout(30_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /Startup rebase stopped.*restored/,
    );

    // Branch is restored cleanly to originalHead and no feature branch pushed
    assert.equal(git(h.repoDir, "rev-parse", "HEAD"), originalHead);
    assert.equal(git(h.repoDir, "status", "--porcelain=v1"), "");
    assert.doesNotMatch(git(h.remoteDir, "show-ref"), /refs\/heads\/maruina\/demo/);
  } finally {
    h.cleanup();
  }
});

test("work-profile ddoghq run executes end-to-end ARP review -> fix -> re-verify -> publish -> settle -> clean", async () => {
  const h = createHarness({ profile: "work", owner: "ddoghq", login: "matteo-ruina_ddog" });
  let firstHead = "";
  let settledSha = "";
  const clock = { now: () => 0, sleep: async () => {} };

  const arpCall: ArpCaller = async (call) => {
    if (call.name === arpTool("get_status")) {
      if (!firstHead) firstHead = call.head;
      return {
        owner: "ddoghq",
        repo: "demo",
        pull_number: 7,
        head_sha: call.head,
        status: call.head === firstHead ? "REVIEW_STATUS_ISSUES_FOUND" : "REVIEW_STATUS_NO_ISSUES_FOUND",
      };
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
              reviewed_sha: firstHead,
              status: settledSha ? "addressed" : "open",
              settlement: settledSha ? { resolution: "addressed", fix_commit_sha: settledSha } : null,
            },
          ],
        };
      }
      if (call.head === firstHead) {
        return {
          owner: "ddoghq",
          repo: "demo",
          pull_number: 7,
          reviewed_sha: firstHead,
          review_in_progress: false,
          finding_count: 1,
          findings: [
            {
              finding_id: 42,
              reviewed_sha: firstHead,
              status: "open",
              settlement: null,
              file_path: "hello.txt",
              start_line: 1,
              end_line: 1,
              body: "Add arp-fixed line",
            },
          ],
        };
      }
      return {
        owner: "ddoghq",
        repo: "demo",
        pull_number: 7,
        reviewed_sha: call.head,
        review_in_progress: false,
        finding_count: 0,
        findings: [],
      };
    }
    if (call.name === arpTool("resolve_finding")) {
      settledSha = String(call.input.fix_commit_sha);
      return {
        finding: {
          finding_id: 42,
          reviewed_sha: firstHead,
          status: "addressed",
          settlement: { resolution: "addressed", fix_commit_sha: settledSha },
        },
      };
    }
    throw new Error(`Unexpected ARP call: ${call.name}`);
  };

  try {
    const runId = await runPlan({
      cwd: h.repoDir,
      plan: h.planPath,
      dbPath: h.dbPath,
      runsDir: h.runsDir,
      models: MODELS,
      profilePath: h.profilePath,
      reviewClock: clock,
      arpCall,
      executable: process.execPath,
      prefix: [h.piBin],
      env: h.env,
      signal: AbortSignal.timeout(30_000),
      confirm: async () => true,
      onEvent: () => {},
    });

    assert.ok(settledSha && settledSha !== firstHead);
    const store = new StageStore(h.dbPath);
    try {
      const run = store.getRun(runId);
      assert.equal(run?.status, "completed");
      assert.equal(run?.outcome, "VERIFIED; ARP complete");
      assert.equal(run?.reviewedHeads, 2);
      const attempts = store.listAttempts(runId);
      assert.deepEqual(
        attempts.map((a) => `${a.stage}:${a.status}`),
        [
          "execute:accepted",
          "execute:accepted",
          "simplify:accepted",
          "verify:accepted",
          "arp-fix:accepted",
          "verify:accepted",
        ],
      );
    } finally {
      store.close();
    }
  } finally {
    h.cleanup();
  }
});

test("blocked slice 2 preserves the full blocker and can be resumed via inspectResume + resumePlan", async () => {
  const h = createHarness();
  const blocker = `Execute blocked at Task 2 — Update hello: Need spec. ${"Detail. ".repeat(150).trimEnd()} Next action: Clarify requirements.`;
  try {
    await assert.rejects(
      () =>
        runPlan({
          cwd: h.repoDir,
          plan: h.planPath,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          models: MODELS,
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [h.piBin],
          env: { ...h.env, PI_STUB_MODE: "block-slice-2" },
          signal: AbortSignal.timeout(30_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      (error) => error instanceof ExecuteBlockedError && error.message === blocker,
    );

    const store = new StageStore(h.dbPath);
    const stoppedRun = store.getLatestRun(h.repoDir);
    try {
      assert.ok(stoppedRun);
      assert.equal(stoppedRun.outcome, blocker);
      assert.equal(store.listAttempts(stoppedRun.id).find((attempt) => attempt.status === "blocked")?.error, blocker);
    } finally {
      store.close();
    }
    assert.equal(stoppedRun.status, "stopped");
    assert.equal(stoppedRun.nextStage, "execute");

    const cp = await inspectResume({ dbPath: h.dbPath, runId: stoppedRun.id, env: h.env });
    assert.equal(cp.nextStage, "execute");

    const resumedId = await resumePlan({
      cwd: h.repoDir,
      runId: stoppedRun.id,
      dbPath: h.dbPath,
      runsDir: h.runsDir,
      models: MODELS,
      profilePath: h.profilePath,
      executable: process.execPath,
      prefix: [h.piBin],
      env: { ...h.env, PI_STUB_MODE: "happy" },
      signal: AbortSignal.timeout(30_000),
      confirm: async () => true,
      onEvent: () => {},
    });

    const store2 = new StageStore(h.dbPath);
    try {
      const finalRun = store2.getRun(resumedId);
      assert.equal(finalRun?.status, "completed");
      assert.equal(finalRun?.resumedFrom, stoppedRun.id);
      assert.equal(finalRun?.prUrl, "https://github.com/maruina/demo/pull/7");
    } finally {
      store2.close();
    }
  } finally {
    h.cleanup();
  }
});

test("resume rejects a verifier matching saved writers, --execute, or --simplify", async () => {
  const h = createHarness();
  try {
    await assert.rejects(
      () =>
        runPlan({
          cwd: h.repoDir,
          plan: h.planPath,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          models: MODELS,
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [h.piBin],
          env: { ...h.env, PI_STUB_MODE: "block-slice-2" },
          signal: AbortSignal.timeout(30_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /Execute blocked at Task 2/,
    );

    const store = new StageStore(h.dbPath);
    const stoppedRun = store.getLatestRun(h.repoDir)!;
    store.close();

    // Verifier matches saved writer (anthropic/claude-opus-4-6) even if execute/simplify changed
    await assert.rejects(
      () =>
        resumePlan({
          cwd: h.repoDir,
          runId: stoppedRun.id,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          models: {
            execute: { provider: "openai", id: "gpt-5.4", thinking: "high" },
            simplify: { provider: "google", id: "gemini-4-neon", thinking: "medium" },
            verify: MODELS.execute,
          },
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [h.piBin],
          env: h.env,
          signal: AbortSignal.timeout(15_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /Choose an independent verifier who did not write this feature/,
    );

    // Verifier matches --simplify model
    await assert.rejects(
      () =>
        resumePlan({
          cwd: h.repoDir,
          runId: stoppedRun.id,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          models: {
            execute: MODELS.execute,
            simplify: MODELS.simplify,
            verify: MODELS.simplify,
          },
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [h.piBin],
          env: h.env,
          signal: AbortSignal.timeout(15_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /Choose an independent verifier who did not write this feature/,
    );
  } finally {
    h.cleanup();
  }
});

test("inspectResume blocks simplify or verify resume when a verdict already exists for currentHead", async () => {
  const h = createHarness();
  try {
    // Complete all plan tasks locally so checkpoint would otherwise be valid for simplify/verify
    const planText = fs.readFileSync(h.planPath, "utf8").replaceAll("- [ ] ", "- [x] ");
    fs.writeFileSync(h.planPath, planText);
    git(h.repoDir, "add", "plans/demo/plan.md");
    git(h.repoDir, "commit", "-m", "feat: complete tasks");
    const head = git(h.repoDir, "rev-parse", "HEAD");
    const baseSha = git(h.repoDir, "rev-parse", "HEAD~1");
    const planBlob = git(h.repoDir, "rev-parse", `${baseSha}:plans/demo/plan.md`);

    const store = new StageStore(h.dbPath);
    const runId = "run-1700000000000-11111111-2222-4333-8444-555555555555";
    store.createRun({
      id: runId,
      status: "stopped",
      phase: "simplify",
      nextStage: "verify",
      worktree: h.repoDir,
      planRel: "plans/demo/plan.md",
      planBlob,
      branch: "maruina/demo",
      baseBranch: "main",
      baseSha,
      originalHead: baseSha,
      currentHead: head,
      pinnedBase: baseSha,
      models: MODELS,
      writers: ["anthropic/claude-opus-4-6"],
      simplifiedBy: "openai/gpt-5.4",
      resumedFrom: null,
    });

    // Without a verdict marker, inspectResume succeeds
    const cp = await inspectResume({ dbPath: h.dbPath, runId, env: h.env });
    assert.equal(cp.nextStage, "verify");

    // Recording a verdict for head blocks simplify/verify resume
    store.recordVerdict(head, runId, "BLOCKED");
    store.close();

    await assert.rejects(
      () => inspectResume({ dbPath: h.dbPath, runId, env: h.env }),
      /already has a verify verdict/,
    );
  } finally {
    h.cleanup();
  }
});

for (const scenario of [
  { mode: "execute-no-handoff", recovery: "verifier", failure: /Recovery used verifier model/, approvals: 0 },
  { mode: "execute-no-handoff", recovery: "no-progress", failure: /Recovery made no committed task progress/, approvals: 0 },
  { mode: "execute-no-handoff", recovery: "execute-commit", failure: undefined, approvals: 0 },
  { mode: "simplify-no-handoff", recovery: "simplify-commit", failure: undefined, approvals: 0 },
  { mode: "simplify-no-handoff", recovery: "no-progress", failure: /Recovered writer not accepted/, approvals: 1 },
  { mode: "repair-blocked", recovery: "verifier", failure: /Recovery used verifier model/, approvals: 0 },
  { mode: "repair-no-commit", recovery: "verifier", failure: /Recovery used verifier model/, approvals: 0 },
]) {
  test(`${scenario.mode} with Rex ${scenario.recovery}: validates recovery before proceeding`, async () => {
    const h = createHarness();
    const sockPath = path.join(h.root, "rex.sock");
    const server = net.createServer();
    await new Promise<void>((resolve) => server.listen(sockPath, resolve));
    const endpoint = `unix://${sockPath}`;
    const uid = process.getuid?.() ?? 0;

    const rexStub = path.join(h.root, "rex-stub.mjs");
    fs.writeFileSync(
      rexStub,
      `import * as fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
const args = process.argv.slice(2);
const serverIdx = args.indexOf("--server");
let cmdIdx = serverIdx >= 0 ? serverIdx + 2 : 0;
while (cmdIdx < args.length && args[cmdIdx].startsWith("-")) cmdIdx++;
const cmd = args[cmdIdx];
if (cmd === "whoami") {
  console.log(JSON.stringify({
    endpoint: ${JSON.stringify(endpoint)},
    session_id: "session:s1",
    block_id: "block:anchor",
    api_revision: 18,
    principal: { kind: "peer", transport: "unix", uid: ${uid} },
  }));
} else if (cmd === "split") {
  const sessIdx = args.indexOf("--session");
  const mode = process.env.PI_STUB_MODE;
  const recovery = ${JSON.stringify(scenario.recovery)};
  const cwd = ${JSON.stringify(h.repoDir)};
  const sessionDir = args[args.indexOf("--session-dir") + 1];
  const verifier = JSON.stringify({ type: "model_change", provider: "google", modelId: "gemini-4-neon" }) + "\\n";
  if (mode.startsWith("repair-")) {
    if (path.basename(sessionDir) !== "recovery-sessions" || sessIdx !== -1) throw new Error("Expected separate recovery-sessions");
    const failure = path.join(sessionDir, "..", "failure.txt");
    const findings = path.join(sessionDir, "..", "findings.json");
    const prompt = args.at(-1);
    if (![failure, findings].every(file => prompt.includes(file))) throw new Error("Missing recovery prompt input paths");
    const detail = fs.readFileSync(failure, "utf8");
    if (!detail.includes("Missing final line") || !detail.includes(mode === "repair-blocked" ? "Need operator input" : "Repair made no commit")) {
      throw new Error("Expected verify and repair failure reasons");
    }
    fs.writeFileSync(path.join(sessionDir, "rex.jsonl"), JSON.stringify({ type: "session", id: "rex", cwd }) + "\\n" + verifier);
  } else if (recovery === "verifier") {
    fs.appendFileSync(args[sessIdx + 1], verifier);
  } else if (recovery.endsWith("-commit")) {
    const planFile = ${JSON.stringify(h.planPath)};
    const file = path.join(cwd, "hello.txt");
    if (recovery === "execute-commit") {
      fs.writeFileSync(planFile, fs.readFileSync(planFile, "utf8").replaceAll("- [ ]", "- [x]"));
      execFileSync("git", ["add", planFile], { cwd });
    }
    fs.appendFileSync(file, "Rex fix\\n");
    execFileSync("git", ["add", file], { cwd });
    execFileSync("git", ["commit", "-m", "fix: recover stage"], { cwd });
  }
  console.log(JSON.stringify({ anchor_id: "block:anchor", block_ids: ["block:rec1"] }));
} else if (cmd === "block" && args[cmdIdx + 1] === "call" && args.at(-1) === "process") {
  console.log(JSON.stringify({ child: { pid: 999999 }, foreground: { pid: 999999 }, last_exit: { exit_code: 0 } }));
} else if (cmd === "block" && args[cmdIdx + 1] === "call" && args.at(-1) === "program_status") {
  console.log(JSON.stringify({ records: [] }));
} else if (cmd === "wait") {
  console.log(JSON.stringify({ exit_code: 0 }));
} else if (cmd === "block" && args[cmdIdx + 1] === "list") {
  console.log(JSON.stringify({ blocks: [{ block_id: "block:rec1" }] }));
} else if (cmd === "block" && args[cmdIdx + 1] === "close") {
  console.log(JSON.stringify({ ok: true }));
} else if (cmd === "events") {
  process.exit(0);
}
  `,
      { mode: 0o755 },
    );

    try {
      let approvals = 0;
      const options = recoveryOptions(h, scenario.mode, {
        rexCommand: [process.execPath, rexStub],
        approve: async () => { approvals++; return false; },
        retryBackoffMs: 60_000,
      });
      Object.assign(options.env!, { REX_SERVER: endpoint, REX_SESSION: "session:s1", REX_BLOCK: "block:anchor" });
      if (scenario.failure) await assert.rejects(runPlan(options), scenario.failure);
      else await runPlan(options);
      assert.equal(approvals, scenario.approvals);
      const { attempts, events } = readRun(h);
      assert.equal(events.filter((event) => event.type === "recovery_start").length, 1);
      assert.deepEqual([...new Set(events.filter((event) => event.type === "recovery_opened").map((event) => event.payload.blockId))], ["block:rec1"]);
      if (scenario.mode.startsWith("repair-")) {
        const repair = attempts.find((item) => item.stage === "repair")!;
        assert.equal(repair.status, "failed");
        assert.equal(fs.existsSync(path.join(path.dirname(repair.sessionFile!), "..", "findings.json")), false);
      } else {
        const stage = scenario.mode.startsWith("execute") ? "execute" : "simplify";
        assert.deepEqual(readLaunches(h, stage).map(({ isResume }) => isResume), [false, true]);
        const attempt = attempts.find((row) => row.stage === stage)!;
        assert.equal(attempt.status, scenario.failure ? "failed" : "recovered");
        assert.equal(attempt.turns, 2);
        assert.ok(attempt.elapsedMs > 0);
        assert.ok(attempt.sessionFile?.endsWith(".jsonl"));
        if (stage === "execute") assert.equal(attempt.stderrTail, "fixture diagnostic");
        assert.match(attempt.error ?? "", /did not call submit_stage_handoff/);
        assert.equal(attempt.lastActivity, "waiting on model");
      }
    } finally {
      server.close();
      h.cleanup();
    }
  });
}

test("continueFromPlan continues from slice 2 after plan.md was edited mid-run, using merge-base and preserving prior writers", async () => {
  const h = createHarness();
  try {
    const mainSha = git(h.repoDir, "rev-parse", "main");

    // Simulate Slice 1 completed manually + plan.md edited with a new note (changing plan blob).
    fs.writeFileSync(path.join(h.repoDir, "hello.txt"), "hello\n");
    const editedPlan =
      PLAN_TEXT.replace(
        "- [ ] Add hello.txt",
        "- [x] Add hello.txt\n**Execution writer:** `openai/gpt-5.4`",
      ) + "\n<!-- edited after slice 1 -->\n";
    fs.writeFileSync(h.planPath, editedPlan);
    git(h.repoDir, "add", "hello.txt", "plans/demo/plan.md");
    git(h.repoDir, "commit", "-m", "feat: slice 1 + plan edit");

    // Verifier matching prior writer in plan.md must be rejected.
    await assert.rejects(
      () =>
        runPlan({
          cwd: h.repoDir,
          plan: h.planPath,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          continueFromPlan: true,
          models: {
            execute: MODELS.execute,
            simplify: MODELS.execute,
            verify: { provider: "openai", id: "gpt-5.4", thinking: "high" },
          },
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [h.piBin],
          env: h.env,
          signal: AbortSignal.timeout(15_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /did not write earlier slices/,
    );

    // Continuing with an independent verifier executes only Slice 2 -> simplify -> verify -> publish.
    const runId = await runPlan({
      cwd: h.repoDir,
      plan: h.planPath,
      dbPath: h.dbPath,
      runsDir: h.runsDir,
      continueFromPlan: true,
      models: MODELS,
      profilePath: h.profilePath,
      executable: process.execPath,
      prefix: [h.piBin],
      env: h.env,
      signal: AbortSignal.timeout(30_000),
      confirm: async () => true,
      onEvent: () => {},
    });

    const store = new StageStore(h.dbPath);
    try {
      const run = store.getRun(runId);
      assert.equal(run?.status, "completed");
      assert.equal(run?.baseSha, mainSha);
      assert.ok(run?.writers.includes("openai/gpt-5.4"));
      assert.ok(run?.writers.includes("anthropic/claude-opus-4-6"));
      const attempts = store.listAttempts(runId);
      assert.deepEqual(
        attempts.map((a) => `${a.stage}:${a.status}`),
        ["execute:accepted", "simplify:accepted", "verify:accepted"],
      );
    } finally {
      store.close();
    }
  } finally {
    h.cleanup();
  }
});

function stackedOptions(h: ReturnType<typeof createHarness>) {
  return {
    cwd: h.launchDir,
    dbPath: h.dbPath,
    runsDir: h.runsDir,
    models: MODELS,
    profilePath: h.profilePath,
    executable: process.execPath,
    prefix: [h.piBin],
    env: { ...h.env, PI_STUB_EXPECTED_BASELINE: h.parentCommit },
    signal: AbortSignal.timeout(30_000),
    confirm: async (decision: string) => {
      assert.match(decision, /maruina\/demo into maruina\/parent/);
      assert.ok(!fs.existsSync(h.writesFile));
      return true;
    },
    onEvent: (_event: EngineEvent) => {},
  };
}

for (const interrupted of [false, true]) {
  test(interrupted ? "resume keeps the stacked base and original verification baseline" :
    "stacked --continue from main verifies and publishes into the selected parent", async () => {
    const h = createHarness({ stacked: true });
    try {
      const launchHead = git(h.launchDir, "rev-parse", "HEAD");
      const originalHead = git(h.repoDir, "rev-parse", "HEAD");
      fs.writeFileSync(h.planPath, PLAN_TEXT.replaceAll("- [ ] ", "- [x] "));
      git(h.repoDir, "commit", "-am", "feat: finish slices");
      const candidate = git(h.repoDir, "rev-parse", "HEAD");
      git(h.repoDir, "push", h.remoteDir, "maruina/demo");

      const opts = stackedOptions(h);
      const start = { ...opts, plan: h.planPath, baseBranch: STACK_BASE, continueFromPlan: true };
      let runId: string;
      if (interrupted) {
        const stop = new AbortController();
        await assert.rejects(runPlan({
          ...start,
          signal: AbortSignal.any([opts.signal, stop.signal]),
          onEvent: (event) => {
            if (event.type === "checkpoint") stop.abort(new Error("Test interruption"));
          },
        }), /Test interruption/);
        assert.ok(!fs.existsSync(h.writesFile));
        const store = new StageStore(h.dbPath);
        const checkpoint = store.getLatestRun(h.repoDir)!;
        store.close();
        assert.equal(checkpoint.nextStage, "verify");
        assert.equal(checkpoint.baseBranch, STACK_BASE);
        assert.equal(checkpoint.pinnedBase, h.parentTip);
        runId = await resumePlan({ ...opts, runId: checkpoint.id });
      } else {
        runId = await runPlan(start);
      }

      const store = new StageStore(h.dbPath);
      try {
        const run = store.getRun(runId)!;
        assert.equal(run.status, "completed");
        assert.equal(run.baseBranch, STACK_BASE);
        assert.equal(run.baseSha, h.parentCommit);
        assert.equal(run.pinnedBase, h.parentTip);
        assert.equal(run.currentHead, candidate);
      } finally {
        store.close();
      }
      assert.notEqual(h.parentCommit, launchHead);
      assert.notEqual(h.parentCommit, h.parentTip);
      assert.notEqual(h.parentCommit, originalHead);
      assert.equal(git(h.launchDir, "branch", "--show-current"), "main");
      assert.equal(git(h.launchDir, "rev-parse", "HEAD"), launchHead);
      assert.equal(git(h.repoDir, "branch", "--show-current"), "maruina/demo");
      assert.equal(git(h.remoteDir, "rev-parse", "refs/heads/maruina/demo"), candidate);
      assert.equal(JSON.parse(fs.readFileSync(h.stateFile, "utf8")).prBase, STACK_BASE);
      assert.equal(fs.readFileSync(h.writesFile, "utf8"), "push\npr create\n");
    } finally {
      h.cleanup();
    }
  });
}

test("stacked startup rebases onto the selected parent and reuses the matching PR", async () => {
  const h = createHarness({ stacked: true });
  try {
    git(h.repoDir, "push", h.remoteDir, "maruina/demo");
    fs.writeFileSync(h.stateFile, JSON.stringify({ prCreated: true, prBase: STACK_BASE }));
    const opts = stackedOptions(h);
    const runId = await runPlan({
      ...opts,
      env: { ...h.env, PI_STUB_EXPECTED_BASELINE: h.parentTip },
      plan: h.planPath,
      baseBranch: STACK_BASE,
      confirm: async (decision) => {
        assert.match(decision, /force-push maruina\/demo with a lease/);
        return opts.confirm(decision);
      },
    });
    const store = new StageStore(h.dbPath);
    try {
      const run = store.getRun(runId)!;
      assert.equal(run.baseSha, h.parentTip);
      assert.equal(store.listAttempts(runId)[0]?.stage, "startup-check");
      assert.equal(git(h.remoteDir, "rev-parse", "refs/heads/maruina/demo"), run.currentHead);
      assert.equal(git(h.repoDir, "merge-base", run.currentHead, STACK_BASE), h.parentTip);
    } finally {
      store.close();
    }
    assert.equal(fs.readFileSync(h.writesFile, "utf8"), "push\npush\n");
  } finally {
    h.cleanup();
  }
});

test("stacked startup rejects a missing base, the feature branch, and an existing PR into main before writes", async () => {
  const h = createHarness({ stacked: true });
  try {
    git(h.repoDir, "push", h.remoteDir, "maruina/demo");
    fs.writeFileSync(h.stateFile, JSON.stringify({ prCreated: true, prBase: "main" }));
    const opts = {
      ...stackedOptions(h),
      plan: h.planPath,
      confirm: async () => assert.fail("Invalid base must be rejected before confirmation"),
    };
    await assert.rejects(runPlan({ ...opts, baseBranch: "maruina/missing" }), /Cannot pin remote base refs\/heads\/maruina\/missing/);
    await assert.rejects(runPlan({ ...opts, baseBranch: "maruina/demo" }), /must differ from the feature branch/);
    await assert.rejects(runPlan({ ...opts, baseBranch: STACK_BASE }), /PR base main differs from selected base maruina\/parent/);
    assert.ok(!fs.existsSync(h.writesFile));
  } finally {
    h.cleanup();
  }
});

test("startup crash before session creation surfaces child error instead of missing-session error", async () => {
  const h = createHarness();
  try {
    const crashBin = path.join(h.root, "pi-crash.mjs");
    fs.writeFileSync(
      crashBin,
      `process.stderr.write('Error: Unknown provider "bad-provider"\\n'); process.exit(1);\n`,
      { mode: 0o755 },
    );

    await assert.rejects(
      () =>
        runPlan({
          cwd: h.repoDir,
          plan: h.planPath,
          dbPath: h.dbPath,
          runsDir: h.runsDir,
          models: MODELS,
          profilePath: h.profilePath,
          executable: process.execPath,
          prefix: [crashBin],
          env: h.env,
          signal: AbortSignal.timeout(15_000),
          confirm: async () => true,
          onEvent: () => {},
        }),
      /Unknown provider "bad-provider"/,
    );
  } finally {
    h.cleanup();
  }
});
