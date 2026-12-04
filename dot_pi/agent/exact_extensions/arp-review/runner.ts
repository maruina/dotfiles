import { execFile } from "node:child_process";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  anchorFinding,
  ArpOperatorError,
  buildArpFixPrompt,
  createDirectArpCaller,
  reviewPublished,
  validateArpFixIteration,
  type ArpCaller,
  type FindingFix,
  type ReviewClock,
} from "../_shared/arp.ts";
import { createGit, isDefaultBranch, runGitAsync } from "../_shared/git.ts";
import {
  isWorkGitHubOrg,
  parseGitHubOwnerRepo,
  parsePullRequestUrl,
  routedGhEnv,
  scrubbedGhEnv,
} from "../_shared/github.ts";
import { runChild, stageChildExtensions, type ModelChoice } from "../_shared/pi-child.ts";
import { getProfile } from "../_shared/profile.ts";
import { createPublisher } from "../_shared/publish.ts";
import { childActivityEvent, type EngineEvent, type Phase } from "../_shared/stage-ui.ts";
import { newRunId, StageStore } from "../stage-runner/store.ts";

const execFileAsync = promisify(execFile);

const DEFAULT_MAX_HEADS = 5;
const MAX_ALLOWED_HEADS = 10;

export function parseArpReviewArgs(arg: string): { maxHeads: number; prUrl?: string } {
  const usage = `Use /arp-review [<pr-url>] [--max-heads <N>] with an integer from 1 to ${MAX_ALLOWED_HEADS}.`;
  const input = arg.trim();
  if (!input) return { maxHeads: DEFAULT_MAX_HEADS };
  const tokens = input.split(/\s+/);
  let maxHeads: number | undefined;
  let prUrl: string | undefined;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token === "--max-heads" || token.startsWith("--max-heads=")) {
      if (maxHeads !== undefined) throw new Error(usage);
      const raw = token === "--max-heads" ? tokens[++i] : token.slice("--max-heads=".length);
      if (!raw || !/^[0-9]+$/.test(raw)) throw new Error(usage);
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_ALLOWED_HEADS) throw new Error(usage);
      maxHeads = parsed;
      continue;
    }
    if (token.startsWith("-") || prUrl !== undefined) throw new Error(usage);
    try {
      prUrl = parsePullRequestUrl(token).url;
    } catch {
      throw new Error(usage);
    }
  }
  return { maxHeads: maxHeads ?? DEFAULT_MAX_HEADS, ...(prUrl ? { prUrl } : {}) };
}

export type ArpReviewOptions = {
  cwd: string;
  dbPath: string;
  runsDir: string;
  model: ModelChoice;
  maxHeads: number;
  prUrl?: string;
  signal: AbortSignal;
  onEvent: (event: EngineEvent) => void;
  confirm: (target: string, signal: AbortSignal) => Promise<boolean>;
  now?: () => number;
  profilePath?: string;
  reviewClock?: ReviewClock;
  arpCall?: ArpCaller;
  executable?: string;
  prefix?: string[];
  env?: NodeJS.ProcessEnv;
  idleMs?: number;
  wallMs?: number;
};

async function resolvePrWorktree(params: {
  owner: string;
  repo: string;
  branch: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
}): Promise<string> {
  const { owner, repo, branch, cwd, env } = params;
  const home = env.HOME || os.homedir();
  const targetRepo = `${owner}/${repo}`.toLowerCase();
  const candidates = [
    cwd,
    path.join(home, "dd", repo),
    path.join(home, "go", "src", "github.com", owner, repo),
    path.join(home, "go", "src", "github.com", "DataDog", repo),
  ];

  const seen = new Set<string>();
  let checkout: string | undefined;
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    let top: string;
    try {
      top = fs.realpathSync(await runGitAsync(candidate, ["rev-parse", "--show-toplevel"], { env }));
    } catch {
      continue;
    }
    if (seen.has(top)) continue;
    seen.add(top);
    let remotes: string[];
    try {
      remotes = (await runGitAsync(top, ["remote", "get-url", "--all", "origin"], { env })).split("\n");
    } catch {
      continue;
    }
    if (
      remotes.some((remote) => {
        const parsed = parseGitHubOwnerRepo(remote);
        return parsed && `${parsed.owner}/${parsed.repo}`.toLowerCase() === targetRepo;
      })
    ) {
      checkout = top;
      break;
    }
  }
  if (!checkout) throw new Error(`No local checkout found for ${owner}/${repo}`);

  const blocks = (await runGitAsync(checkout, ["worktree", "list", "--porcelain"], { env })).split(/\r?\n\r?\n/);
  const targetRef = `refs/heads/${branch}`;
  const matches: string[] = [];
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    const worktreeLine = lines.find((line) => line.startsWith("worktree "));
    if (!worktreeLine) continue;
    if (lines.some((line) => line === "prunable" || line.startsWith("prunable "))) continue;
    if (lines.includes(`branch ${targetRef}`)) matches.push(worktreeLine.slice("worktree ".length));
  }
  if (matches.length === 0) throw new Error(`No local worktree found for branch ${branch} of ${owner}/${repo}`);
  if (matches.length > 1) throw new Error(`Multiple local worktrees found for branch ${branch}: ${matches.join(", ")}`);
  return fs.realpathSync(matches[0]);
}

export async function runArpReview(o: ArpReviewOptions): Promise<string> {
  if (!Number.isInteger(o.maxHeads) || o.maxHeads < 1 || o.maxHeads > MAX_ALLOWED_HEADS) {
    throw new Error(`Expected maxHeads from 1 to ${MAX_ALLOWED_HEADS}`);
  }
  const env = scrubbedGhEnv(o.env ?? process.env);
  let cwd: string;
  let branch: string;
  let requestedPrUrl: string | undefined;

  if (o.prUrl) {
    o.signal.throwIfAborted();
    const parsedPr = parsePullRequestUrl(o.prUrl);
    requestedPrUrl = parsedPr.url;
    if (getProfile(env, o.profilePath) !== "work") throw new Error("/arp-review requires the work profile");
    if (!isWorkGitHubOrg(parsedPr.owner)) {
      throw new Error("/arp-review requires a ddoghq/* or ddoghq-sandbox/* repository");
    }
    const ghEnv = await routedGhEnv(
      parsedPr.owner,
      "work",
      async (cmd, args, runCwd, timeout, runEnv) => {
        try {
          const { stdout } = await execFileAsync(cmd, args, {
            cwd: runCwd,
            env: runEnv,
            encoding: "utf8",
            timeout,
            maxBuffer: 1024 * 1024,
            signal: o.signal,
            killSignal: "SIGKILL",
          });
          return stdout.trim() || null;
        } catch (error) {
          if (o.signal.aborted) throw error;
          return null;
        }
      },
      { cwd: o.cwd, timeoutMs: 10_000, baseEnv: env },
    );
    if (!ghEnv) throw new Error("Missing GitHub API credential");

    const { stdout: prViewRaw } = await execFileAsync(
      "gh",
      [
        "pr", "view", String(parsedPr.number),
        "--repo", `${parsedPr.owner}/${parsedPr.repo}`,
        "--json", "number,url,state,headRefOid,headRefName,baseRefName,headRepository,headRepositoryOwner,isCrossRepository",
      ],
      { cwd: o.cwd, env: ghEnv, encoding: "utf8", timeout: 30_000, maxBuffer: 1024 * 1024, signal: o.signal, killSignal: "SIGKILL" },
    );
    const prView = JSON.parse(prViewRaw) as {
      state?: string;
      isCrossRepository?: boolean;
      headRepositoryOwner?: { login?: string };
      headRepository?: { name?: string };
      headRefName?: string;
    };
    if (prView.state !== "OPEN") {
      throw new Error(`No open PR for ${parsedPr.url} (state: ${prView.state ?? "unknown"})`);
    }
    if (
      prView.isCrossRepository !== false ||
      `${prView.headRepositoryOwner?.login}/${prView.headRepository?.name}`.toLowerCase() !==
        `${parsedPr.owner}/${parsedPr.repo}`.toLowerCase()
    ) {
      throw new Error("Conflicting PR target");
    }
    branch = prView.headRefName ?? "";
    if (!branch || isDefaultBranch(branch, "")) throw new Error("Choose a feature branch");
    cwd = await resolvePrWorktree({ owner: parsedPr.owner, repo: parsedPr.repo, branch, cwd: o.cwd, env });
  } else {
    cwd = fs.realpathSync(await runGitAsync(o.cwd, ["rev-parse", "--show-toplevel"], { env }));
    branch = await runGitAsync(cwd, ["symbolic-ref", "--short", "HEAD"], { env });
    if (isDefaultBranch(branch, "")) throw new Error("Choose a feature branch or pass /arp-review <pr-url>");
  }

  const git = createGit(cwd, env);
  const defaultBranch = await git.originDefaultBranch({ requireOrigin: true });
  if (isDefaultBranch(branch, defaultBranch)) {
    throw new Error("Choose a feature branch or pass /arp-review <pr-url>");
  }
  await git.assertCleanBranch(branch);

  const runId = newRunId();
  const sessionRoot = path.join(o.runsDir, runId);
  fs.mkdirSync(sessionRoot, { recursive: true, mode: 0o700 });

  const store = new StageStore(o.dbPath);
  const now = o.now ?? (() => performance.now());
  const phase = (p: Exclude<Phase, "recovery">) => o.onEvent({ type: "phase", phase: p, at: now() });
  const message = (text: string) => o.onEvent({ type: "message", message: text });

  let lockAcquired = false;
  let head: string | undefined;
  let prUrl: string | undefined;
  let openIds = "";
  let pending: { head: string; fixes: FindingFix[] } | undefined;

  try {
    store.acquireLock(cwd, runId);
    lockAcquired = true;

    const originalHead = await git.head();
    head = originalHead;

    const checkCandidate = async (expectedHead: string) => {
      o.signal.throwIfAborted();
      await git.assertCleanBranch(branch);
      if (!store.ownsLock(cwd, runId) || (await git.head()) !== expectedHead) {
        throw new Error("Worktree lock or local HEAD changed");
      }
    };
    await checkCandidate(originalHead);

    const publisher = createPublisher(cwd, o.profilePath, env, o.signal);
    const { target, remoteHead, lookup } = await publisher.inspect();
    prUrl = target.pr ?? undefined;
    if (target.profile !== "work") throw new Error("/arp-review requires the work profile");
    if (!target.review) throw new Error("/arp-review requires a ddoghq/* or ddoghq-sandbox/* repository");
    if (target.branch !== branch || target.base !== defaultBranch) {
      throw new Error("GitHub target differs from local branch or base");
    }
    if (!prUrl) throw new Error("No open PR for the feature branch");

    const pr = await lookup();
    if (!pr || pr.url !== prUrl || (requestedPrUrl && pr.url !== requestedPrUrl)) {
      throw new Error("Open PR changed before confirmation");
    }
    if (remoteHead !== head || pr.headRefOid !== head) {
      throw new Error(`Heads differ: local ${head}, remote ${remoteHead}, PR ${pr.headRefOid}`);
    }

    let checkRemoteHead = async (readSignal: AbortSignal) => {
      const current = await lookup(readSignal);
      if (current?.url !== pr.url || current.headRefOid !== originalHead) {
        throw new Error(`PR head changed; expected ${originalHead}, observed ${current?.headRefOid ?? "no matching open PR"}`);
      }
    };

    const decision =
      `Profile: ${target.profile}. SSH repository: ${target.url}. Branch: ${branch}. PR: ${pr.url}. ` +
      `HEAD: ${head}. GitHub login: ${target.login}. Head limit: ${o.maxHeads}. ` +
      "Authorize up to one silent ARP review request per head when ARP permits it, non-force pushes of tested fix commits, and permanent addressed settlements for fixed findings. " +
      "Cancellation does not undo completed remote writes.";

    if (!(await o.confirm(decision, o.signal))) {
      throw new Error("ARP review declined; no remote write");
    }
    o.signal.throwIfAborted();
    await checkCandidate(originalHead);
    await checkRemoteHead(o.signal);

    o.onEvent({ type: "run-start", runId });
    const arpCall = o.arpCall ?? createDirectArpCaller({ env });

    for (let reviewedHeads = 1; ; reviewedHeads++) {
      o.signal.throwIfAborted();
      const prev = head;
      const label = `head ${reviewedHeads} of ${o.maxHeads}`;
      phase("review");
      message(`Reviewing ${label}: ${pr.url} at ${prev}`);

      const findings = await reviewPublished({
        repo: target.repo,
        number: pr.number,
        url: pr.url,
        head: prev,
        signal: o.signal,
        clock: o.reviewClock,
        call: arpCall,
        onEvent: o.onEvent,
        fixes: pending?.fixes,
        settlementReason: "Author-tested fix",
        checkHead: async (readSignal) => {
          await checkRemoteHead(readSignal);
          await checkCandidate(prev);
        },
      });
      pending = undefined;
      if (findings.length === 0) break;

      const open = findings.map((f) => f.id).join(", ");
      openIds = `; open finding IDs: ${open}`;
      message(`Open findings for ${pr.url} at ${prev}: ${open}`);
      if (reviewedHeads >= o.maxHeads) {
        throw new Error(`${label}: head limit reached`);
      }

      phase("fix");
      await checkCandidate(prev);
      const anchored = await Promise.all(findings.map((f) => anchorFinding(git, prev, f)));
      await checkRemoteHead(o.signal);
      await checkCandidate(prev);

      const childRes = await runChild({
        cwd,
        model: o.model,
        prompt: buildArpFixPrompt(prev, anchored, { mode: "standalone", baseBranch: target.base }),
        handoffStage: "arp-fix",
        sessionDir: path.join(sessionRoot, `arp-fix-${reviewedHeads}`, "sessions"),
        extensions: stageChildExtensions(env, "arp-fix", o.profilePath),
        excludeTools: ["mcp__*", "codemode", "tool_search"],
        env: { ...env, PI_STAGE_RUNNER_ARP_FIX_BASE: prev },
        executable: o.executable,
        prefix: o.prefix,
        idleMs: o.idleMs,
        wallMs: o.wallMs,
        signal: o.signal,
        now,
        onActivity: (activity) => o.onEvent(childActivityEvent(activity)),
        onSkills: (labels) => o.onEvent({ type: "skills", labels }),
      });

      if (!childRes.handoff) throw new Error("ARP fix child did not call submit_stage_handoff");
      await git.assertCleanBranch(branch);
      const candidate = await git.head();
      const fixes = await validateArpFixIteration({
        git,
        prev,
        candidate,
        handoff: childRes.handoff,
        findings,
      });

      phase("publish");
      await checkRemoteHead(o.signal);
      const published = await publisher.publish(target, candidate, () => checkCandidate(candidate));
      head = candidate;
      openIds = "";
      pending = { head: candidate, fixes };
      checkRemoteHead = published.checkHead;
      o.onEvent({ type: "published", url: published.url, number: published.number, head: candidate });
    }

    message(`ARP complete - No issues found: ${pr.url} at ${head}`);
    return runId;
  } catch (error) {
    const context = prUrl ? `${prUrl} at ${head}` : head ? `local HEAD ${head}` : "";
    const reason = error instanceof Error ? error.message : String(error);
    const unsettled =
      pending && !reason.includes("remaining IDs:")
        ? `; pushed SHA ${pending.head}; unsettled finding IDs: ${pending.fixes.map((f) => f.id).join(", ")}`
        : "";
    const operatorDetail = error instanceof ArpOperatorError ? error.detail : "";
    const detail = `${operatorDetail}${openIds}${unsettled}`;
    const fullMessage =
      (context && reason.startsWith(context)
        ? reason
        : [context, o.signal.aborted ? "ARP review canceled" : reason].filter(Boolean).join("; ")) + detail;
    if (error instanceof ArpOperatorError) throw new ArpOperatorError(error.detail, fullMessage);
    throw new Error(fullMessage);
  } finally {
    if (lockAcquired) {
      try {
        store.releaseLock(cwd, runId);
      } catch {
        // Best-effort lock cleanup.
      }
    }
    store.close();
  }
}
