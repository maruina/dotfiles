import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import stageRunnerHandoff, { validateHandoffPayload } from "./_handoff.ts";
import { handoff } from "./_runner.ts";

function loadTool(env: Record<string, string | undefined>) {
  const saved = {
    PI_STAGE_RUNNER_HANDOFF: process.env.PI_STAGE_RUNNER_HANDOFF,
    PI_STAGE_RUNNER_STAGE: process.env.PI_STAGE_RUNNER_STAGE,
    PI_DESIGN_HANDOFF: process.env.PI_DESIGN_HANDOFF,
    PI_DESIGN_STAGE: process.env.PI_DESIGN_STAGE,
  };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  let registered: any;
  try {
    stageRunnerHandoff({
      registerTool(def: unknown) {
        registered = def;
      },
    } as unknown as ExtensionAPI);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
  return registered;
}

test("submit_stage_handoff registers only when stage-runner handoff env is set", () => {
  assert.equal(loadTool({ PI_STAGE_RUNNER_HANDOFF: undefined, PI_STAGE_RUNNER_STAGE: undefined }), undefined);
  assert.equal(loadTool({ PI_STAGE_RUNNER_HANDOFF: "/tmp/x.json", PI_STAGE_RUNNER_STAGE: "unknown" }), undefined);
});

test("submit_stage_handoff validates schema and writes a 0600 JSON file", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sr-handoff-"));
  try {
    const out = path.join(dir, "handoff.json");
    const tool = loadTool({ PI_STAGE_RUNNER_HANDOFF: out, PI_STAGE_RUNNER_STAGE: "verify" });
    assert.ok(tool);
    await assert.rejects(
      () => tool.execute("1", { summary: "Done", status: "success" }),
      /Invalid verdict/,
    );
    await tool.execute("2", { summary: "Verified cleanly", status: "VERIFIED", findings: [] });
    assert.equal(statSync(out).mode & 0o777, 0o600);
    assert.deepEqual(JSON.parse(readFileSync(out, "utf8")), {
      schemaVersion: 1,
      stage: "verify",
      summary: "Verified cleanly",
      status: "VERIFIED",
      findings: [],
    });
    const execute = loadTool({ PI_STAGE_RUNNER_HANDOFF: out, PI_STAGE_RUNNER_STAGE: "execute" });
    await execute.execute("3", { summary: "Done", status: "success" });
    assert.deepEqual(handoff(out, "execute"), { schemaVersion: 1, stage: "execute", summary: "Done", status: "success" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("submit_stage_handoff registers for design-draft and design-plan env vars", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "sr-design-handoff-"));
  try {
    const out = path.join(dir, "handoff.json");
    const tool = loadTool({
      PI_STAGE_RUNNER_HANDOFF: undefined,
      PI_STAGE_RUNNER_STAGE: undefined,
      PI_DESIGN_HANDOFF: out,
      PI_DESIGN_STAGE: "design-draft",
    });
    assert.ok(tool);
    await tool.execute("1", { summary: "Draft ready", designPath: "plans/a/design.md", draftCommit: "a".repeat(40) });
    assert.equal(statSync(out).mode & 0o777, 0o600);
    assert.equal(JSON.parse(readFileSync(out, "utf8")).stage, "design-draft");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("submit_stage_handoff exposes only the flat fields for its stage", () => {
  for (const [stage, fields] of Object.entries({
    execute: "summary status blocker",
    simplify: "summary status blocker",
    verify: "summary status findings",
    "startup-check": "summary status head planBlob reason",
    "arp-fix": "summary findings",
    "pr-draft": "summary title body blocked",
    "design-draft": "summary designPath draftCommit",
    "design-review": "summary status reviewedBlob questions",
    "design-plan": "summary planPath planCommit",
  })) {
    const { parameters } = loadTool({ PI_STAGE_RUNNER_HANDOFF: "/tmp/unused.json", PI_STAGE_RUNNER_STAGE: stage });
    assert.equal(parameters.type, "object");
    assert.deepEqual(Object.keys(parameters.properties).sort(), fields.split(" ").sort(), stage);
    assert.doesNotMatch(JSON.stringify(parameters), /"anyOf"/);
  }
});

test("submit_stage_handoff rejects invalid fix evidence before writing", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "sr-fix-handoff-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, "handoff.json");
  const tool = loadTool({ PI_STAGE_RUNNER_HANDOFF: out, PI_STAGE_RUNNER_STAGE: "arp-fix" });
  const fixed = { id: 1, disposition: "fixed", fixSha: "a".repeat(40), changeSummary: "ok" };
  for (const findings of [[{ ...fixed, changeSummary: " ".repeat(1023) + "ok" }], [fixed, fixed], [{ ...fixed, fixSha: "a".repeat(64) }]]) {
    await assert.rejects(() => tool.execute("1", { summary: "Fixed", findings }), /Invalid arp-fix findings|Duplicate finding/);
    assert.throws(() => statSync(out), { code: "ENOENT" });
  }
  await tool.execute("2", { summary: "Fixed", findings: [fixed] });
  assert.equal(statSync(out).mode & 0o777, 0o600);
  assert.deepEqual(handoff(out, "arp-fix").findings, [fixed]);
});

test("validateHandoffPayload validates arp-fix findings entries", () => {
  const base = { schemaVersion: 1, stage: "arp-fix", summary: "Fixed finding" };
  assert.throws(() => validateHandoffPayload(base, "arp-fix"), /Invalid arp-fix findings/);
  assert.throws(() => validateHandoffPayload({ ...base, findings: [{ id: 1, disposition: "fixed" }] }, "arp-fix"), /Invalid arp-fix findings/);
  assert.throws(() => validateHandoffPayload({ ...base, findings: [{ id: 1, disposition: "needs-operator" }] }, "arp-fix"), /Invalid arp-fix findings/);
  assert.doesNotThrow(() =>
    validateHandoffPayload(
      {
        ...base,
        findings: [
          { id: 1, disposition: "fixed", fixSha: "a".repeat(40), changeSummary: "Fixed bug" },
          { id: 2, disposition: "needs-operator", reason: "Requires scope decision" },
        ],
      },
      "arp-fix",
    ),
  );
});

test("validateHandoffPayload validates pr-draft title/body and blocked payloads", () => {
  const base = { schemaVersion: 1, stage: "pr-draft", summary: "Prepared PR draft" };
  assert.throws(() => validateHandoffPayload(base, "pr-draft"), /Invalid pr-draft title or body/);
  assert.throws(() => validateHandoffPayload({ ...base, title: "line1\nline2", body: "ok" }, "pr-draft"), /Invalid pr-draft title or body/);
  assert.throws(() => validateHandoffPayload({ ...base, blocked: "missing diff", title: "x", body: "y" }, "pr-draft"), /Invalid pr-draft blocked payload/);
  assert.doesNotThrow(() => validateHandoffPayload({ ...base, title: "feat: add foo", body: "## Summary\nDone." }, "pr-draft"));
  assert.doesNotThrow(() => validateHandoffPayload({ ...base, blocked: "Missing verification evidence" }, "pr-draft"));
});
