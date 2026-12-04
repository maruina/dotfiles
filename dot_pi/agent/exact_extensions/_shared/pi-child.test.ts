import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ChildRunError, parseNdjsonStream, providerExtensions, readSessionInfo, runChild, WallTimeoutError, type ChildActivity } from "./pi-child.ts";

const MODEL = { provider: "anthropic", id: "claude-opus-4-6", thinking: "high" };

function writeStubPi(dir: string, code: string): string {
  const file = path.join(dir, "pi-stub.mjs");
  fs.writeFileSync(file, code, { mode: 0o755 });
  return file;
}

test("parseNdjsonStream parses events, skips empty lines, and rejects oversized or incomplete events", async () => {
  const events: unknown[] = [];
  for await (const ev of parseNdjsonStream([Buffer.from('\n{"type":"session","id":"s1"}\n\n{"type":"turn_start"}\n')])) {
    events.push(ev);
  }
  assert.equal(events.length, 2);

  await assert.rejects(async () => {
    for await (const _ of parseNdjsonStream([Buffer.from('{"incomplete":true')])) {
      // consume
    }
  }, /Incomplete Pi JSON event/);

  await assert.rejects(async () => {
    const huge = Buffer.alloc(16 * 1024 * 1024 + 10, "a");
    for await (const _ of parseNdjsonStream([huge])) {
      // consume
    }
  }, /Oversized Pi JSON event/);
});

test("runChild rejects missing session header", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-child-no-sess-"));
  try {
    const stub = writeStubPi(
      tmp,
      `process.stdout.write(JSON.stringify({ type: "agent_start" }) + "\\n");`,
    );
    await assert.rejects(
      () =>
        runChild({
          cwd: tmp,
          model: MODEL,
          prompt: "hello",
          sessionDir: path.join(tmp, "sessions"),
          executable: process.execPath,
          prefix: [stub],
          signal: AbortSignal.timeout(5_000),
        }),
      /Missing session header/,
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runChild enforces idle timeout and throws resumable WallTimeoutError on wall-clock timeout", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-child-timeout-"));
  try {
    const hangStub = writeStubPi(
      tmp,
      `import * as fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
const sessionDir = args[args.indexOf("--session-dir") + 1];
fs.mkdirSync(sessionDir, { recursive: true });
fs.writeFileSync(path.join(sessionDir, "s1.jsonl"), JSON.stringify({ type: "session", id: "s1", cwd: process.cwd() }) + "\\n");
process.stdout.write(JSON.stringify({ type: "session", id: "s1" }) + "\\n");
process.on("SIGTERM", () => process.exit(143));
setInterval(() => {}, 1000);
`,
    );

    // Idle timeout
    await assert.rejects(
      () =>
        runChild({
          cwd: tmp,
          model: MODEL,
          prompt: "hang",
          sessionDir: path.join(tmp, "idle-sessions"),
          executable: process.execPath,
          prefix: [hangStub],
          idleMs: 120,
          wallMs: 5_000,
          signal: AbortSignal.timeout(5_000),
        }),
      /inactivity timeout/,
    );

    // Wall-clock timeout -> WallTimeoutError with resumable=true
    await assert.rejects(
      () =>
        runChild({
          cwd: tmp,
          model: MODEL,
          prompt: "hang",
          sessionDir: path.join(tmp, "wall-sessions"),
          executable: process.execPath,
          prefix: [hangStub],
          idleMs: 5_000,
          wallMs: 120,
          signal: AbortSignal.timeout(5_000),
        }),
      (err: unknown) => {
        assert.ok(err instanceof WallTimeoutError);
        assert.equal(err.sessionId, "s1");
        assert.equal(err.resumable, true);
        assert.ok(err.sessionFile?.endsWith("s1.jsonl"));
        return true;
      },
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("runChild reports overlapping tools and retry events in the injected clock domain", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-child-activity-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const start = (id: string, name: string) => ({ type: "tool_execution_start", toolCallId: id, toolName: name });
  const end = (id: string) => ({ type: "tool_execution_end", toolCallId: id });
  const events = [
    { type: "session", id: "s1" }, { type: "turn_start" },
    start("1", "bash"), start("2", "read"), end("1"), end("2"),
    { type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "ENOTFOUND" } },
    { type: "turn_end" },
    { type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 20, errorMessage: "ENOTFOUND" },
    { type: "auto_retry_end", success: false, finalError: "fetch failed" },
    { type: "agent_settled", aborted: false },
  ];
  const stub = writeStubPi(tmp, `for (const event of ${JSON.stringify(events)}) console.log(JSON.stringify(event));`);
  const activity: ChildActivity[] = [];
  let now = 0;
  const result = await runChild({
    cwd: tmp, model: MODEL, prompt: "hello", sessionDir: path.join(tmp, "sessions"),
    executable: process.execPath, prefix: [stub], signal: AbortSignal.timeout(5_000),
    now: () => ++now, onActivity: (event) => activity.push(event),
  });
  assert.deepEqual(activity.slice(1, 6).map((event) => [event.turn, event.lastEventAt, event.activeTool]), [
    [1, 3, undefined], [1, 4, { name: "bash", startedAt: 4 }], [1, 5, { name: "bash", startedAt: 4 }],
    [1, 6, { name: "read", startedAt: 5 }], [1, 7, undefined],
  ]);
  assert.equal(activity.find((event) => event.lastEventAt === 8)?.lastError, "ENOTFOUND");
  assert.equal(activity.find((event) => event.lastEventAt === 9)?.turn, 1);
  assert.deepEqual(activity.find((event) => event.lastEventAt === 10)?.retrying, { attempt: 1, maxAttempts: 3, delayMs: 20 });
  assert.ok(activity.some((event) => event.lastEventAt === 11 && event.lastError === "fetch failed" && !event.retrying));
  assert.equal(result.handoff, undefined);
  assert.equal(result.lastError, "fetch failed");
  assert.equal(result.transientError, true);

  const assistantOnly = writeStubPi(tmp, `for (const event of ${JSON.stringify(events.filter((event) => !event.type.startsWith("auto_retry")))}) console.log(JSON.stringify(event));`);
  const second = await runChild({
    cwd: tmp, model: MODEL, prompt: "hello", sessionDir: path.join(tmp, "sessions"),
    executable: process.execPath, prefix: [assistantOnly], signal: AbortSignal.timeout(5_000),
  });
  assert.equal(second.lastError, "ENOTFOUND");
  assert.equal(second.transientError, true);
});

test("runChild preserves failure telemetry and rejects unsafe session resumes", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-child-failure-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  for (const mode of ["exit", "invalid", "cancel", "idle"] as const) {
    const controller = new AbortController();
    const stub = writeStubPi(tmp, `
import fs from "node:fs";
const dir = process.argv[process.argv.indexOf("--session-dir") + 1];
fs.writeFileSync(dir + "/s1.jsonl", JSON.stringify({ type: "session", id: "s1" }) + "\\n");
console.error("test diagnostic");
console.log(JSON.stringify({ type: "session", id: "s1" }));
console.log(JSON.stringify({ type: "turn_start" }));
console.log(JSON.stringify({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "ECONNRESET" } }));
${mode === "exit" ? "process.exitCode = 1;" : mode === "invalid" ? 'console.log("not JSON");' : "setInterval(() => {}, 1000);"}
`);
    await assert.rejects(runChild({
      cwd: tmp, model: MODEL, prompt: "hello", sessionDir: path.join(tmp, mode),
      executable: process.execPath, prefix: [stub], signal: controller.signal,
      idleMs: 500, wallMs: 5_000,
      onActivity: (activity) => { if (mode === "cancel" && activity.lastError) controller.abort(); },
    }), (error: unknown) => {
      assert.ok(error instanceof ChildRunError, mode);
      assert.equal(error.turns, 1, mode);
      assert.ok(error.elapsedMs > 0, mode);
      assert.equal(error.sessionId, "s1", mode);
      assert.ok(error.sessionFile?.endsWith("s1.jsonl"), mode);
      assert.equal(error.stderrTail, "test diagnostic", mode);
      assert.equal(error.lastError, "ECONNRESET", mode);
      assert.equal(error.transientError, true, mode);
      assert.equal(error.resumable, mode === "exit", mode);
      return true;
    });
  }
});

test("readSessionInfo extracts writer models and rejects mismatched cwd or session ID", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-child-sessinfo-"));
  try {
    const realTmp = fs.realpathSync(tmp);
    const sessionDir = path.join(realTmp, "sessions");
    fs.mkdirSync(sessionDir, { recursive: true });
    fs.writeFileSync(
      path.join(sessionDir, "s1.jsonl"),
      [
        JSON.stringify({ type: "session", id: "s1", cwd: realTmp }),
        JSON.stringify({ type: "model_change", provider: "anthropic", modelId: "claude-opus-4-6" }),
        JSON.stringify({ type: "message", message: { role: "assistant", provider: "openai", model: "gpt-5.4" } }),
      ].join("\n") + "\n",
    );

    const info = readSessionInfo(sessionDir, realTmp, "s1");
    assert.equal(info.sessionId, "s1");
    assert.deepEqual(info.models.sort(), ["anthropic/claude-opus-4-6", "openai/gpt-5.4"]);

    assert.throws(() => readSessionInfo(sessionDir, os.tmpdir(), "s1"), /Saved session identity mismatch/);
    assert.throws(() => readSessionInfo(sessionDir, realTmp, "wrong-id"), /Expected saved Pi session/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("providerExtensions and runChild load cost-router only when provider is cost-router and file exists", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-child-cost-router-"));
  try {
    const extPath = path.join(
      tmp,
      "go/src/github.com/DataDog/datadog-pi-packages/packages/cost-router/extensions/cost-router/index.ts",
    );
    const env = { ...process.env, HOME: tmp };

    // Missing file -> empty
    assert.deepEqual(providerExtensions(env, "cost-router"), []);

    fs.mkdirSync(path.dirname(extPath), { recursive: true });
    fs.writeFileSync(extPath, "export default function () {}\n");

    assert.deepEqual(providerExtensions(env, "cost-router"), [extPath]);
    assert.deepEqual(providerExtensions(env, "anthropic"), []);

    const stub = writeStubPi(
      tmp,
      `const args = process.argv.slice(2);
const exts = [];
for (let i = 0; i < args.length; i++) if (args[i] === "--extension") exts.push(args[i + 1]);
process.stdout.write(JSON.stringify({ type: "session", id: "s1" }) + "\\n");
process.stdout.write(JSON.stringify({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: JSON.stringify(exts) }] } }) + "\\n");
process.stdout.write(JSON.stringify({ type: "agent_settled", aborted: false }) + "\\n");
`,
    );

    const routed = await runChild({
      cwd: tmp,
      model: { provider: "cost-router", id: "auto", thinking: "high" },
      prompt: "hello",
      sessionDir: path.join(tmp, "sessions-routed"),
      extensions: [extPath], // deduplicated
      env,
      executable: process.execPath,
      prefix: [stub],
      signal: AbortSignal.timeout(5_000),
    });
    assert.deepEqual(JSON.parse(routed.lastText), [extPath]);

    const direct = await runChild({
      cwd: tmp,
      model: MODEL,
      prompt: "hello",
      sessionDir: path.join(tmp, "sessions-direct"),
      env,
      executable: process.execPath,
      prefix: [stub],
      signal: AbortSignal.timeout(5_000),
    });
    assert.deepEqual(JSON.parse(direct.lastText), []);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
