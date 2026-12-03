import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseNdjsonStream, providerExtensions, readSessionInfo, runChild, WallTimeoutError } from "./pi-child.ts";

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
