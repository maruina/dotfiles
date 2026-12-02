import assert from "node:assert/strict";
import * as fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildRecoveryArgv,
  isRootRecordWorking,
  openRecoveryPane,
  parseRecoveryStatusEvent,
  type RecoveryOwnership,
} from "./recovery.ts";

test("buildRecoveryArgv scrubs GitHub tokens and sets PI_STAGE_RUNNER_CHILD=1", () => {
  const argv = buildRecoveryArgv(
    { provider: "anthropic", id: "claude-opus-4-6", thinking: "high" },
    ["--session", "/tmp/s.jsonl"],
    { agentDir: "/tmp/agent" },
  );
  assert.equal(argv[0], "env");
  assert.ok(argv.includes("-u"));
  assert.ok(argv.includes("GH_TOKEN"));
  assert.ok(argv.includes("GITHUB_TOKEN"));
  assert.ok(argv.includes("PI_STAGE_RUNNER_CHILD=1"));
  assert.ok(argv.includes("PI_CODING_AGENT_DIR=/tmp/agent"));
  assert.ok(argv.includes("pi"));
});

test("parseRecoveryStatusEvent and isRootRecordWorking track root program_status for target block only", () => {
  const workingEv = JSON.stringify({
    type: "session_event",
    payload: {
      event: {
        type: "block_event",
        payload: {
          block_id: "block:rec1",
          creator_name: "com.superlogical.terminal",
          name: "program_status_changed",
          payload: { id: "", record: { state: "working" } },
        },
      },
    },
  });
  assert.equal(parseRecoveryStatusEvent(workingEv, "block:rec1"), true);
  assert.equal(parseRecoveryStatusEvent(workingEv, "block:other"), undefined);

  const removedEv = JSON.stringify({
    type: "session_event",
    payload: {
      event: {
        type: "block_event",
        payload: {
          block_id: "block:rec1",
          creator_name: "com.superlogical.terminal",
          name: "program_status_removed",
          payload: { ids: [""] },
        },
      },
    },
  });
  assert.equal(parseRecoveryStatusEvent(removedEv, "block:rec1"), false);
  assert.equal(isRootRecordWorking({ records: [{ id: "", state: "working" }] }), true);
  assert.equal(isRootRecordWorking({ records: [{ id: "child", state: "working" }] }), false);
});

test("openRecoveryPane verifies peer, splits pane, tracks ownership, waits for exit, and closes block", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sr-rec-"));
  const sockPath = path.join(tmp, "rex.sock");
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(sockPath, resolve));
  const endpoint = `unix://${sockPath}`;

  const rexStub = path.join(tmp, "rex-stub.mjs");
  const uid = process.getuid?.() ?? 0;
  fs.writeFileSync(
    rexStub,
    `const args = process.argv.slice(2);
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
  // Exit cleanly when watcher runs
  process.exit(0);
} else {
  process.stderr.write("Unexpected rex args: " + JSON.stringify(args) + "\\n");
  process.exit(1);
}
`,
    { mode: 0o755 },
  );

  const ownerships: Array<RecoveryOwnership | null> = [];
  try {
    await openRecoveryPane({
      cwd: tmp,
      env: { ...process.env, REX_SERVER: endpoint, REX_SESSION: "session:s1", REX_BLOCK: "block:anchor" },
      rex: [process.execPath, rexStub],
      argv: buildRecoveryArgv({ provider: "a", id: "b", thinking: "low" }, []),
      signal: AbortSignal.timeout(5_000),
      onOwnership: (state) => ownerships.push(state ? { ...state } : null),
      onStatus: () => {},
    });
    assert.ok(ownerships.some((o) => o?.block === "block:rec1" && o?.pid === 999999));
    assert.equal(ownerships.at(-1), null);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
