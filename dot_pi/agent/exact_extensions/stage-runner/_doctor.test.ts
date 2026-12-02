import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import test from "node:test";
import { workExtensions } from "./_child.ts";
import { formatDoctorReport, runDoctor, type DoctorInput } from "./_doctor.ts";

function baseInput(overrides: Partial<DoctorInput> = {}): DoctorInput {
  const cwd = "/repo/worktree";
  return {
    cwd,
    root: "/tmp/lifecycle-runs",
    piVersion: "1.7.0",
    scopedModels: [
      { provider: "ai-gw-anthropic", id: "claude-opus-5-5" },
      { provider: "ai-gw-google", id: "gemini-4-neon" },
    ],
    env: { ...process.env, PI_PROFILE: "work" },
    checkRex: async () => {},
    execCommand: async (bin, args) => {
      if (bin === "git" && args[0] === "rev-parse") return cwd;
      if (bin === "git" && args[2] === "refs/remotes/origin/HEAD") return "origin/main";
      if (bin === "git" && args[2] === "HEAD") return "maruina/feat";
      if (bin === "git" && args[0] === "status") return "";
      if (bin === "git" && args[0] === "config" && args[2] === "commit.gpgsign") return "true";
      if (bin === "git" && args[0] === "config" && args[2] === "gpg.format") return "ssh";
      if (bin === "ssh-add") return "ssh-ed25519 AAAA key";
      throw Error(`unexpected command: ${bin} ${args.join(" ")}`);
    },
    inspectTarget: async () => ({
      profile: "work",
      repo: "ddoghq/demo",
      branch: "maruina/feat",
      login: "matteo-ruina_ddog",
      pr: null,
      review: true,
    }),
    checkArpToken: async () => {},
    exists: (file) => workExtensions({ ...process.env }).includes(file),
    realpath: (p) => p,
    ...overrides,
  };
}

test("runDoctor passes when all prerequisites are satisfied", async () => {
  const report = await runDoctor(baseInput());
  assert.equal(report.ok, true);
  assert.equal(report.checks.filter((c) => c.name !== "Pi version").every((c) => c.status === "pass"), true);
  const formatted = formatDoctorReport(report);
  assert.match(formatted, /^Stage runner doctor: ready\n/);
  assert.match(formatted, /\[INFO\] Pi version: 1\.7\.0/);
  assert.match(formatted, /\[PASS\] Scoped models: 2 distinct models across 2 vendors/);
  assert.match(formatted, /\[PASS\] GitHub target: work profile · ddoghq\/demo \(matteo-ruina_ddog\) · new draft PR · ARP eligible/);
});

test("runDoctor reports failures for Rex error, single model, retained lock, and broken signing", async () => {
  const cwd = "/repo/worktree";
  const expectedLock = path.join("/tmp/lifecycle-runs", "lock-" + createHash("sha256").update(cwd).digest("hex"));
  const report = await runDoctor(
    baseInput({
      scopedModels: [{ provider: "ai-gw-google", id: "gemini-4-neon" }],
      checkRex: async () => {
        throw Error("Rex API revision 17 is too old");
      },
      exists: (filePath) => filePath === expectedLock,
      execCommand: async (bin, args) => {
        if (bin === "git" && args[0] === "rev-parse") return cwd;
        if (bin === "git" && args[2] === "refs/remotes/origin/HEAD") return "origin/main";
        if (bin === "git" && args[2] === "HEAD") return "maruina/feat";
        if (bin === "git" && args[0] === "status") return " M file.ts";
        if (bin === "git" && args[0] === "config" && args[2] === "commit.gpgsign") return "true";
        if (bin === "git" && args[0] === "config" && args[2] === "gpg.format") return "ssh";
        if (bin === "ssh-add") throw Error("Could not open a connection to your authentication agent");
        throw Error("unexpected");
      },
    }),
  );
  assert.equal(report.ok, false);
  const byName = new Map(report.checks.map((c) => [c.name, c]));
  assert.equal(byName.get("Rex")?.status, "fail");
  assert.equal(byName.get("Scoped models")?.status, "fail");
  assert.equal(byName.get("Worktree")?.status, "warn");
  assert.equal(byName.get("Worktree lock")?.status, "fail");
  assert.match(byName.get("Worktree lock")?.detail ?? "", /lock-/);
  assert.equal(byName.get("Commit signing")?.status, "fail");
  assert.match(formatDoctorReport(report), /^Stage runner doctor: issues found\n/);
});

test("runDoctor warns on same-vendor scoped models and default branch without failing", async () => {
  const report = await runDoctor(
    baseInput({
      scopedModels: [
        { provider: "ai-gw-google", id: "gemini-4-neon" },
        { provider: "ai-gw-google", id: "gemini-4-carbon" },
      ],
      execCommand: async (bin, args) => {
        if (bin === "git" && args[0] === "rev-parse") return "/repo/worktree";
        if (bin === "git" && args[2] === "refs/remotes/origin/HEAD") return "origin/main";
        if (bin === "git" && args[2] === "HEAD") return "main";
        if (bin === "git" && args[0] === "status") return "";
        if (bin === "git" && args[0] === "config" && args[2] === "commit.gpgsign") return "false";
        throw Error("unexpected");
      },
      inspectTarget: async () => assert.fail("Must not call inspectTarget on main"),
    }),
  );
  assert.equal(report.ok, true);
  const byName = new Map(report.checks.map((c) => [c.name, c]));
  assert.equal(byName.get("Scoped models")?.status, "warn");
  assert.equal(byName.get("Worktree")?.status, "warn");
  assert.equal(byName.get("GitHub target")?.status, "warn");
});

for (const originHead of ["origin/trunk", undefined]) {
  test(`runDoctor checks origin default branch (${originHead ?? "missing"})`, async () => {
    const input = baseInput({ inspectTarget: async () => assert.fail("Must not inspect this target") });
    const report = await runDoctor({ ...input, execCommand: async (bin, args, cwd, signal) => {
      if (args[0] === "remote") return "origin";
      if (args[2] === "HEAD") return "trunk";
      if (args[2] === "refs/remotes/origin/HEAD") {
        if (originHead) return originHead;
        throw Error("not a symbolic ref");
      }
      return input.execCommand!(bin, args, cwd, signal);
    } });
    assert.equal(report.ok, Boolean(originHead));
    assert.equal(report.checks.find(c => c.name === "Worktree")?.status, originHead ? "warn" : "fail");
    if (originHead) assert.equal(report.checks.find(c => c.name === "GitHub target")?.status, "warn");
    else assert.match(formatDoctorReport(report), /Cannot establish origin default branch/);
  });
}

for (const missing of [false, true]) {
  test(`runDoctor checks the canonical lock root (missing: ${missing})`, async () => {
    const input = baseInput();
    const canonicalWorktree = "/canonical/worktree";
    const lock = path.join("/canonical/runs", "lock-" + createHash("sha256").update(canonicalWorktree).digest("hex"));
    const report = await runDoctor({ ...input,
      realpath: (file) => {
        if (file === input.cwd) return canonicalWorktree;
        assert.equal(file, input.root);
        if (missing) throw Object.assign(Error("absent"), { code: "ENOENT" });
        return "/canonical/runs";
      },
      exists: (file) => file === lock || input.exists!(file),
    });
    assert.equal(report.checks.find(c => c.name === "Worktree lock")?.status, missing ? "pass" : "fail");
    assert.equal(report.ok, missing);
  });
}

test("runDoctor reports ARP auth failure without credential text", async () => {
  const report = await runDoctor(baseInput({ checkArpToken: async () => { throw Error("synthetic-private-token"); } }));
  assert.equal(report.ok, false);
  assert.equal(report.checks.find(c => c.name === "ARP auth")?.status, "fail");
  assert.doesNotMatch(formatDoctorReport(report), /synthetic-private-token/);
});

for (const missing of workExtensions(process.env)) {
  test(`runDoctor reports missing work extension ${missing}`, async () => {
    const input = baseInput();
    const report = await runDoctor({ ...input, exists: (file) => file !== missing && input.exists!(file) });
    assert.equal(report.ok, false);
    assert.ok(report.checks.some(c => c.status === "fail" && c.detail.includes(missing)));
  });
}
