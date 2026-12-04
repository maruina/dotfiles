import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createGit } from "./git.ts";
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

test("repair handoff accepts only a matching writer status and complete blocker", () => {
  const repair = { schemaVersion: 1, stage: "repair", summary: "Fixed finding" };
  const blocker = { step: "test", reason: "failed", evidence: "log", nextAction: "fix test" };
  assert.equal(validateHandoffPayload({ ...repair, status: "success" }, "repair").status, "success");
  assert.equal(validateHandoffPayload({ ...repair, status: "blocked", blocker }, "repair").status, "blocked");
  assert.throws(() => validateHandoffPayload({ ...repair, status: "blocked", blocker: { ...blocker, evidence: " " } }, "repair"), /Invalid writer status or blocker/);
  assert.throws(() => validateHandoffPayload({ ...repair, status: "VERIFIED" }, "repair"), /Invalid writer status or blocker/);
  assert.throws(() => validateHandoffPayload({ ...repair, stage: "execute", status: "success" }, "repair"), /Invalid handoff header/);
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

test("arp-fix handoff reports invalid SHAs and accepts a corrected submission in the same tool instance", async (t) => {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "arp-fix-handoff-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const git = createGit(cwd);
  await git.run(["init", "-b", "main"]);
  await git.run(["config", "user.name", "Test"]);
  await git.run(["config", "user.email", "test@example.com"]);
  await git.run(["config", "commit.gpgsign", "false"]);
  await git.run(["config", "core.hooksPath", "/dev/null"]);
  await git.run(["commit", "--allow-empty", "-m", "root"]);
  await git.run(["branch", "side"]);
  await git.run(["commit", "--allow-empty", "-m", "published head"]);
  const base = await git.head();
  await git.run(["switch", "side"]);
  await git.run(["commit", "--allow-empty", "-m", "side commit"]);
  const side = await git.head();
  await git.run(["switch", "main"]);
  await git.run(["merge", "--no-ff", "--no-edit", "side"]);
  const fix = await git.head();

  const prevStage = process.env.PI_STAGE_RUNNER_STAGE;
  const prevBase = process.env.PI_STAGE_RUNNER_ARP_FIX_BASE;
  process.env.PI_STAGE_RUNNER_STAGE = "arp-fix";
  process.env.PI_STAGE_RUNNER_ARP_FIX_BASE = base;
  t.after(() => {
    if (prevStage === undefined) delete process.env.PI_STAGE_RUNNER_STAGE;
    else process.env.PI_STAGE_RUNNER_STAGE = prevStage;
    if (prevBase === undefined) delete process.env.PI_STAGE_RUNNER_ARP_FIX_BASE;
    else process.env.PI_STAGE_RUNNER_ARP_FIX_BASE = prevBase;
  });
  let submit!: (id: string, params: unknown, signal: undefined, update: undefined, ctx: { cwd: string }) =>
    Promise<{ details: { payload: { findings: Array<{ fixSha: string }> } } }>;
  stageRunnerHandoff({
    registerTool(def: { execute: typeof submit }) {
      submit = def.execute;
    },
  } as never);
  const handoff = (fixSha: string) => submit("call", {
    summary: "Fixed",
    findings: [{ id: 1, disposition: "fixed", fixSha, changeSummary: "Fix" }],
  }, undefined, undefined, { cwd });

  for (const invalid of [SHA, base, side]) {
    await assert.rejects(handoff(invalid), (error: Error) => {
      assert.match(error.message, /Finding 1 fixing SHA is outside the fix range/);
      assert.match(error.message, new RegExp(`Recent eligible full SHAs:\\n${fix}$`));
      return true;
    });
  }
  assert.equal((await handoff(fix)).details.payload.findings[0].fixSha, fix);
});
