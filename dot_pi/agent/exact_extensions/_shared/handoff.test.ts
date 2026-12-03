import assert from "node:assert/strict";
import test from "node:test";
import stageRunnerHandoff, { validateArpFixFindings, validateHandoffPayload } from "./handoff.ts";

const SHA = "a".repeat(40);

test("validateHandoffPayload validates execute and simplify success and blocked payloads", () => {
  const ok = validateHandoffPayload(
    { schemaVersion: 1, stage: "execute", summary: "Done slice 1", status: "success" },
    "execute",
  );
  assert.equal(ok.status, "success");

  const blocked = validateHandoffPayload(
    {
      schemaVersion: 1,
      stage: "simplify",
      summary: "Cannot simplify",
      status: "blocked",
      blocker: { step: "tests", reason: "flaky", evidence: "log", nextAction: "fix test" },
    },
    "simplify",
  );
  assert.equal(blocked.status, "blocked");

  assert.throws(
    () => validateHandoffPayload({ schemaVersion: 1, stage: "execute", summary: "x", status: "blocked" }, "execute"),
    /Invalid writer status or blocker/,
  );
});

test("validateHandoffPayload validates verify, startup-check, pr-draft, and arp-fix", () => {
  const verified = validateHandoffPayload(
    { schemaVersion: 1, stage: "verify", summary: "All green", status: "VERIFIED", findings: [] },
    "verify",
  );
  assert.equal(verified.status, "VERIFIED");

  assert.throws(
    () => validateHandoffPayload({ schemaVersion: 1, stage: "verify", summary: "bad", status: "PASS" }, "verify"),
    /Invalid verify verdict/,
  );

  const fits = validateHandoffPayload(
    { schemaVersion: 1, stage: "startup-check", summary: "Fits", head: SHA, planBlob: SHA, status: "fits" },
    "startup-check",
  );
  assert.equal(fits.status, "fits");

  const draft = validateHandoffPayload(
    { schemaVersion: 1, stage: "pr-draft", summary: "Ready", title: "feat: add v2", body: "## Summary\nDone" },
    "pr-draft",
  );
  assert.ok("title" in draft && draft.title === "feat: add v2");

  const draftBlocked = validateHandoffPayload(
    { schemaVersion: 1, stage: "pr-draft", summary: "Missing diff", blocked: "Diff unreadable" },
    "pr-draft",
  );
  assert.ok("blocked" in draftBlocked && draftBlocked.blocked === "Diff unreadable");

  assert.throws(
    () =>
      validateHandoffPayload(
        { schemaVersion: 1, stage: "pr-draft", summary: "x", title: "a", body: "b", blocked: "c" },
        "pr-draft",
      ),
    /Invalid pr-draft blocked payload/,
  );

  const arp = validateHandoffPayload(
    {
      schemaVersion: 1,
      stage: "arp-fix",
      summary: "Fixed #1",
      findings: [
        { id: 1, disposition: "fixed", fixSha: SHA, changeSummary: "Handled nil" },
        { id: 2, disposition: "needs-operator", reason: "Design tradeoff" },
      ],
    },
    "arp-fix",
  );
  assert.equal(arp.findings.length, 2);

  assert.throws(
    () =>
      validateArpFixFindings([
        { id: 1, disposition: "needs-operator", reason: "a" },
        { id: 1, disposition: "needs-operator", reason: "b" },
      ]),
    /Duplicate finding 1/,
  );

  // Oversized payload (> 64 KiB) must be rejected.
  assert.throws(
    () =>
      validateHandoffPayload(
        { schemaVersion: 1, stage: "execute", summary: "x".repeat(66_000), status: "success" },
        "execute",
      ),
    /Oversized handoff/,
  );
});

test("validateHandoffPayload validates plan-review reviewedBlob and findings", () => {
  const finding = {
    severity: "high",
    category: "factual-or-structural",
    title: "Wrong path",
    evidence: "plan.md:12",
    why: "Task edits a missing file",
    suggestedFix: "Use _shared/handoff.ts",
  };
  const base = { schemaVersion: 1, stage: "plan-review", summary: "Reviewed", reviewedBlob: SHA };

  assert.deepEqual(validateHandoffPayload({ ...base, findings: [] }, "plan-review").findings, []);
  assert.equal(validateHandoffPayload({ ...base, findings: [finding] }, "plan-review").findings[0].severity, "high");

  const invalid: Array<[string, Record<string, unknown>]> = [
    ["missing reviewedBlob", { ...base, reviewedBlob: undefined, findings: [] }],
    ["short reviewedBlob", { ...base, reviewedBlob: "abc123", findings: [] }],
    ["missing findings", { ...base }],
    ["invalid severity", { ...base, findings: [{ ...finding, severity: "blocker" }] }],
    ["invalid category", { ...base, findings: [{ ...finding, category: "style" }] }],
    ["blank title", { ...base, findings: [{ ...finding, title: " " }] }],
    ["missing suggestedFix", { ...base, findings: [{ ...finding, suggestedFix: undefined }] }],
  ];
  for (const [label, payload] of invalid) {
    assert.throws(() => validateHandoffPayload(payload, "plan-review"), /Invalid plan-review/, label);
  }
  assert.throws(
    () => validateHandoffPayload({ ...base, summary: "", findings: [] }, "plan-review"),
    /Invalid handoff header/,
  );
  assert.throws(
    () =>
      validateHandoffPayload(
        { ...base, findings: [{ ...finding, evidence: "x".repeat(66_000) }] },
        "plan-review",
      ),
    /Oversized handoff/,
  );
});

test("stageRunnerHandoff registers submit_stage_handoff and returns validated details on stdout without writing files", async () => {
  const prev = process.env.PI_STAGE_RUNNER_STAGE;
  process.env.PI_STAGE_RUNNER_STAGE = "verify";
  let registered: { name: string; execute: (id: string, params: unknown) => Promise<{ details: unknown }> } | undefined;
  try {
    stageRunnerHandoff({
      registerTool(def: unknown) {
        registered = def as typeof registered;
      },
    } as never);
    assert.equal(registered?.name, "submit_stage_handoff");
    const result = await registered!.execute("call-1", {
      summary: "Verified",
      status: "VERIFIED",
      findings: [],
    });
    assert.deepEqual(result.details, {
      stage: "verify",
      payload: { schemaVersion: 1, stage: "verify", summary: "Verified", status: "VERIFIED", findings: [] },
    });
  } finally {
    if (prev === undefined) delete process.env.PI_STAGE_RUNNER_STAGE;
    else process.env.PI_STAGE_RUNNER_STAGE = prev;
  }
});
