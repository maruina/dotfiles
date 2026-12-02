import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { EngineEvent } from "../_shared/stage-ui.ts";
import { inspectResume, resumePlan, runPlan } from "./engine.ts";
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

function createHarness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "sr-engine-"));
  const remoteDir = path.join(root, "origin.git");
  const repoDir = path.join(root, "repo");
  const binDir = path.join(root, "bin");
  const dbPath = path.join(root, "stage-runner.db");
  const runsDir = path.join(root, "runs");
  const profilePath = path.join(root, "profile.json");
  const stateFile = path.join(root, "stub-state.json");

  fs.mkdirSync(remoteDir, { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(profilePath, JSON.stringify({ profile: "personal" }));
  fs.writeFileSync(stateFile, JSON.stringify({ prCreated: false, prHead: "" }));

  git(remoteDir, "init", "--bare", "-b", "main");
  git(repoDir, "init", "-b", "main");
  git(repoDir, "config", "user.email", "test@example.com");
  git(repoDir, "config", "user.name", "Test");
  git(repoDir, "config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(repoDir, "README.md"), "init\n");
  git(repoDir, "add", "README.md");
  git(repoDir, "commit", "-m", "chore: init");
  git(repoDir, "remote", "add", "origin", "git@github.com:maruina/demo.git");
  git(repoDir, "push", "-u", remoteDir, "main");
  git(repoDir, "update-ref", "refs/remotes/origin/main", git(repoDir, "rev-parse", "HEAD"));
  git(repoDir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");

  git(repoDir, "checkout", "-b", "maruina/demo");
  const planPath = path.join(repoDir, "plans", "demo", "plan.md");
  fs.mkdirSync(path.dirname(planPath), { recursive: true });
  fs.writeFileSync(planPath, PLAN_TEXT);
  git(repoDir, "add", "plans/demo/plan.md");
  git(repoDir, "commit", "-m", "docs: add plan");

  // Stub `ssh`: verify login on `-T`, and proxy git-upload-pack / git-receive-pack to local bare repo.
  const sshBin = path.join(binDir, "ssh");
  fs.writeFileSync(
    sshBin,
    `#!/bin/sh
for arg in "$@"; do
  case "$arg" in
    -T)
      echo "Hi maruina! You've successfully authenticated, but GitHub does not provide shell access." >&2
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
echo "Unexpected ssh args: $*" >&2
exit 1
`,
    { mode: 0o755 },
  );

  // Stub `gh` handling auth, api, and pr create/list
  const ghBin = path.join(binDir, "gh");
  fs.writeFileSync(
    ghBin,
    `#!${process.execPath}
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const args = process.argv.slice(2);
const stateFile = ${JSON.stringify(stateFile)};
const remoteDir = ${JSON.stringify(remoteDir)};
const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));

if (args[0] === "auth" && args[1] === "status") {
  console.log(JSON.stringify({ hosts: { "github.com": [{ active: true, login: "maruina" }] } }));
} else if (args[0] === "auth" && args[1] === "token") {
  console.log("fake-token");
} else if (args[0] === "api" && args[1] === "user") {
  console.log(JSON.stringify({ login: "maruina" }));
} else if (args[0] === "api" && args[1] === "repos/maruina/demo") {
  console.log(JSON.stringify({ full_name: "maruina/demo", fork: false, default_branch: "main" }));
} else if (args[0] === "api" && args[1].startsWith("repos/maruina/demo/rules/branches/")) {
  console.log("[]");
} else if (args[0] === "api" && args[1].startsWith("repos/maruina/demo/branches/")) {
  console.log(JSON.stringify({ protected: false }));
} else if (args[0] === "pr" && args[1] === "list") {
  if (!state.prCreated) {
    console.log("[]");
  } else {
    const head = execFileSync("git", ["--git-dir", remoteDir, "rev-parse", "refs/heads/maruina/demo"], { encoding: "utf8" }).trim();
    console.log(JSON.stringify([{
      number: 7,
      url: "https://github.com/maruina/demo/pull/7",
      headRefOid: head,
      headRefName: "maruina/demo",
      baseRefName: "main",
      headRepository: { name: "demo" },
      headRepositoryOwner: { login: "maruina" },
      isCrossRepository: false,
    }]));
  }
} else if (args[0] === "pr" && args[1] === "create") {
  state.prCreated = true;
  fs.writeFileSync(stateFile, JSON.stringify(state));
  console.log("https://github.com/maruina/demo/pull/7");
} else {
  process.stderr.write("Unexpected gh args: " + JSON.stringify(args) + "\\n");
  process.exit(1);
}
`,
    { mode: 0o755 },
  );

  // Stub `pi` emitting real Pi --mode json NDJSON events + submit_stage_handoff tool_execution_end
  const piBin = path.join(binDir, "pi-stub.mjs");
  fs.writeFileSync(
    piBin,
    `import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";

const stage = process.env.PI_STAGE_RUNNER_STAGE;
const mode = process.env.PI_STUB_MODE || "happy";
const cwd = process.cwd();
const args = process.argv.slice(2);
const sessionDir = args[args.indexOf("--session-dir") + 1];
const sessionId = "sess-" + stage + "-" + Date.now();
const sessionFile = path.join(sessionDir, sessionId + ".jsonl");
fs.mkdirSync(sessionDir, { recursive: true });
fs.writeFileSync(sessionFile, JSON.stringify({ type: "session", id: sessionId, cwd }) + "\\n");

const emit = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
emit({ type: "session", id: sessionId });
emit({ type: "agent_start" });
emit({ type: "turn_start" });

const planFile = path.join(cwd, "plans/demo/plan.md");
let payload;

if (stage === "execute") {
  const text = fs.readFileSync(planFile, "utf8");
  if (mode === "block-slice-2" && text.includes("- [x] Add hello.txt")) {
    payload = {
      schemaVersion: 1,
      stage: "execute",
      summary: "Blocked on slice 2",
      status: "blocked",
      blocker: { step: "Task 2", reason: "Need spec", evidence: "none", nextAction: "Clarify" },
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
  payload = { schemaVersion: 1, stage: "simplify", summary: "No simplification needed", status: "success" };
} else if (stage === "verify") {
  payload = { schemaVersion: 1, stage: "verify", summary: "Verified all criteria", status: "VERIFIED", findings: [] };
} else if (stage === "pr-draft") {
  payload = { schemaVersion: 1, stage: "pr-draft", summary: "Drafted PR", title: "feat: demo", body: "## Summary\\nDemo PR" };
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

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? ""}`,
  };

  return {
    root,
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
      confirm: async () => true,
      onEvent: (e) => events.push(e),
    });

    const published = events.find((e) => e.type === "published");
    assert.ok(published && published.type === "published");
    assert.equal(published.url, "https://github.com/maruina/demo/pull/7");

    const store = new StageStore(h.dbPath);
    try {
      const run = store.getRun(runId);
      assert.equal(run?.status, "completed");
      assert.equal(run?.prUrl, "https://github.com/maruina/demo/pull/7");
      assert.equal(store.getLock(h.repoDir), undefined);
      const attempts = store.listAttempts(runId);
      assert.deepEqual(
        attempts.map((a) => `${a.stage}:${a.status}`),
        ["execute:accepted", "execute:accepted", "simplify:accepted", "verify:accepted"],
      );
      const report = store.formatRunInspection(runId);
      assert.match(report, /Status: completed/);
      assert.match(report, /Verified all criteria/);
    } finally {
      store.close();
    }
  } finally {
    h.cleanup();
  }
});

test("blocked slice 2 stops cleanly without recovery and can be resumed via inspectResume + resumePlan", async () => {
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
    const stoppedRun = store.getLatestRun(h.repoDir);
    store.close();
    assert.ok(stoppedRun);
    assert.equal(stoppedRun.status, "stopped");
    assert.equal(stoppedRun.nextStage, "execute");

    // Inspect checkpoint and resume to completion.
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
