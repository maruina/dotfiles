import { execFile } from "node:child_process";
import * as fs from "node:fs";
import { promisify } from "node:util";
import { fetchDdtoolToken } from "../_shared/arp.ts";
import { createGit, isDefaultBranch } from "../_shared/git.ts";
import { qualifiedId } from "../_shared/model.ts";
import { workExtensions } from "../_shared/pi-child.ts";
import { getProfile } from "../_shared/profile.ts";
import { createPublisher, type PublicationTarget } from "../_shared/publish.ts";
import { sanitizeControlChars } from "../_shared/stage-ui.ts";
import { StageStore } from "./store.ts";

const execFileAsync = promisify(execFile);

export type DoctorStatus = "info" | "pass" | "warn" | "fail";
export type DoctorCheck = { name: string; status: DoctorStatus; detail: string };
export type DoctorReport = { ok: boolean; checks: DoctorCheck[] };

export type ScopedModelLike = { provider: string; id: string };

export type DoctorInput = {
  cwd: string;
  dbPath: string;
  piVersion: string;
  scopedModels: ScopedModelLike[];
  env?: NodeJS.ProcessEnv;
  profilePath?: string;
  signal?: AbortSignal;
  checkRex: () => Promise<void>;
  checkArpToken?: (signal: AbortSignal) => Promise<void>;
  execCommand?: (bin: string, args: string[], cwd: string, signal?: AbortSignal) => Promise<string>;
  inspectTarget?: (
    cwd: string,
    profilePath: string | undefined,
    env: NodeJS.ProcessEnv,
    signal: AbortSignal,
  ) => Promise<PublicationTarget>;
  exists?: (filePath: string) => boolean;
};

function clean(value: unknown): string {
  return sanitizeControlChars(value instanceof Error ? value.message : String(value), 240).trim();
}

function vendorOf(model: ScopedModelLike): string {
  const combined = `${model.provider}/${model.id}`.toLowerCase();
  if (combined.includes("anthropic") || combined.includes("claude")) return "anthropic";
  if (combined.includes("google") || combined.includes("gemini")) return "google";
  if (combined.includes("openai") || combined.includes("gpt") || /\bo[134]\b/.test(combined)) return "openai";
  return model.provider.toLowerCase();
}

async function defaultExec(bin: string, args: string[], cwd: string, signal?: AbortSignal): Promise<string> {
  const { stdout } = await execFileAsync(bin, args, {
    cwd,
    timeout: 5_000,
    signal,
    killSignal: "SIGKILL",
    maxBuffer: 256 * 1024,
  });
  return stdout.trim();
}

export async function runDoctor(input: DoctorInput): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];
  const env = input.env ?? process.env;
  const signal = input.signal ?? AbortSignal.timeout(30_000);
  const runCmd = input.execCommand ?? defaultExec;
  const inspectTarget =
    input.inspectTarget ??
    (async (cwd, profilePath, runEnv, sig) => (await createPublisher(cwd, profilePath, runEnv, sig).inspect()).target);
  const checkArpToken =
    input.checkArpToken ??
    (async (sig) => {
      await fetchDdtoolToken(env, sig);
    });
  const exists = input.exists ?? fs.existsSync;

  // 1. Pi version
  checks.push({ name: "Pi version", status: "info", detail: input.piVersion });

  // 2. Rex connectivity
  try {
    await input.checkRex();
    checks.push({ name: "Rex", status: "pass", detail: "Local Rex verified (API revision >= 18)" });
  } catch (error) {
    checks.push({ name: "Rex", status: "fail", detail: clean(error) });
  }

  // 3. Scoped models
  const uniqueModels = new Map<string, ScopedModelLike>();
  for (const model of input.scopedModels) {
    uniqueModels.set(qualifiedId(model.provider, model.id), model);
  }
  const vendors = new Set([...uniqueModels.values()].map(vendorOf));
  if (uniqueModels.size < 2) {
    checks.push({
      name: "Scoped models",
      status: "fail",
      detail: `Found ${uniqueModels.size} scoped model(s); need at least 2 distinct models for an independent verifier`,
    });
  } else if (vendors.size < 2) {
    checks.push({
      name: "Scoped models",
      status: "warn",
      detail: `${uniqueModels.size} distinct models available, but all share one vendor (${[...vendors].join(", ")})`,
    });
  } else {
    checks.push({
      name: "Scoped models",
      status: "pass",
      detail: `${uniqueModels.size} distinct models across ${vendors.size} vendors (${[...vendors].sort().join(", ")})`,
    });
  }

  // 4. Git worktree state
  let topLevel: string | undefined;
  let branch: string | undefined;
  let defaultBranch: string | undefined;
  try {
    const git = createGit(input.cwd, env);
    topLevel = fs.realpathSync(await git.topLevel());
    try {
      branch = await git.branch();
    } catch {
      branch = undefined;
    }
    defaultBranch = await git.originDefaultBranch();
    const dirty = !(await git.isClean());
    const onDefault = branch !== undefined && isDefaultBranch(branch, defaultBranch);
    if (!branch) {
      checks.push({ name: "Worktree", status: "warn", detail: `Detached HEAD in ${topLevel}${dirty ? " (dirty)" : ""}` });
    } else if (dirty) {
      checks.push({ name: "Worktree", status: "warn", detail: `Branch ${branch} has uncommitted changes` });
    } else if (onDefault) {
      checks.push({ name: "Worktree", status: "warn", detail: `Clean checkout on default branch ${branch} (/stage-runner requires a feature branch)` });
    } else {
      checks.push({ name: "Worktree", status: "pass", detail: `Clean feature branch ${branch}` });
    }
  } catch (error) {
    checks.push({ name: "Worktree", status: "fail", detail: topLevel ? clean(error) : `Not a Git worktree: ${clean(error)}` });
  }

  // 5. Worktree lock (in SQLite)
  if (topLevel) {
    try {
      if (exists(input.dbPath)) {
        const store = new StageStore(input.dbPath);
        try {
          const lock = store.getLock(topLevel);
          if (lock) {
            checks.push({
              name: "Worktree lock",
              status: "fail",
              detail: `Lock held by run ${lock.runId} (pid ${lock.pid}, status ${lock.status})`,
            });
          } else {
            checks.push({ name: "Worktree lock", status: "pass", detail: "No active or retained lock" });
          }
        } finally {
          store.close();
        }
      } else {
        checks.push({ name: "Worktree lock", status: "pass", detail: "No active or retained lock" });
      }
    } catch (error) {
      checks.push({ name: "Worktree lock", status: "fail", detail: clean(error) });
    }
  }

  // 6. Commit signing
  if (topLevel) {
    let gpgSign = "";
    try {
      gpgSign = (await runCmd("git", ["config", "--get", "commit.gpgsign"], topLevel, signal)).toLowerCase();
    } catch {
      gpgSign = "false";
    }
    if (gpgSign !== "true") {
      checks.push({ name: "Commit signing", status: "pass", detail: "Not enabled in Git config" });
    } else {
      let format = "openpgp";
      try {
        format = (await runCmd("git", ["config", "--get", "gpg.format"], topLevel, signal)).toLowerCase() || "openpgp";
      } catch {
        format = "openpgp";
      }
      try {
        if (format === "ssh") {
          const keys = await runCmd("ssh-add", ["-L"], topLevel, signal);
          if (!keys) throw new Error("No SSH keys loaded in agent");
          checks.push({ name: "Commit signing", status: "pass", detail: "SSH signing agent reachable" });
        } else {
          await runCmd("gpg-connect-agent", ["/bye"], topLevel, signal);
          checks.push({ name: "Commit signing", status: "pass", detail: "GPG signing agent reachable" });
        }
      } catch (error) {
        checks.push({
          name: "Commit signing",
          status: "fail",
          detail: `${format.toUpperCase()} signing enabled but agent check failed: ${clean(error)}`,
        });
      }
    }
  }

  // 7. Profile, work extensions, GitHub target & ARP auth
  let profile: string;
  try {
    profile = getProfile(env, input.profilePath);
  } catch (error) {
    checks.push({ name: "GitHub target", status: "fail", detail: `Invalid profile: ${clean(error)}` });
    return { ok: checks.every((c) => c.status !== "fail"), checks };
  }

  if (profile === "work") {
    const missing = workExtensions(env, false).filter((file) => !exists(file));
    checks.push(
      missing.length
        ? { name: "Work extensions", status: "fail", detail: `Missing: ${missing.join(", ")}` }
        : { name: "Work extensions", status: "pass", detail: "dd-ai-gateway and pi-client-session-id are installed" },
    );
  }

  if (topLevel && defaultBranch !== undefined) {
    if (!branch || isDefaultBranch(branch, defaultBranch)) {
      checks.push({
        name: "GitHub target",
        status: "warn",
        detail: `Profile ${profile}; switch to a feature branch to verify push and PR target`,
      });
    } else {
      try {
        const target = await inspectTarget(topLevel, input.profilePath, env, signal);
        const prText = target.pr ? `PR ${target.pr}` : "new draft PR";
        const arpText = target.review ? "ARP eligible" : "no ARP";
        checks.push({
          name: "GitHub target",
          status: "pass",
          detail: `${target.profile} profile · ${target.repo} (${target.login}) · ${prText} · ${arpText}`,
        });
        if (target.review) {
          try {
            await checkArpToken(signal);
            checks.push({ name: "ARP auth", status: "pass", detail: "ddtool issued an ARP token" });
          } catch {
            checks.push({ name: "ARP auth", status: "fail", detail: "ARP token check failed. Check `ddtool auth login`." });
          }
        }
      } catch (error) {
        checks.push({ name: "GitHub target", status: "fail", detail: `${profile} profile · ${clean(error)}` });
      }
    }
  }

  return { ok: checks.every((c) => c.status !== "fail"), checks };
}

export function formatDoctorReport(report: DoctorReport): string {
  const tag: Record<DoctorStatus, string> = { info: "[INFO]", pass: "[PASS]", warn: "[WARN]", fail: "[FAIL]" };
  return [
    report.ok ? "Stage runner doctor: ready" : "Stage runner doctor: issues found",
    ...report.checks.map((c) => `${tag[c.status]} ${c.name}: ${c.detail}`),
  ].join("\n");
}
