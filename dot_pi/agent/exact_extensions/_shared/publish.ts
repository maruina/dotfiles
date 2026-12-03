import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createGit, isDefaultBranch, isFullSha } from "./git.ts";
import { isWorkGitHubOrg, parseGitHubOwnerRepo, scrubbedGhEnv, selectGitHubLogin } from "./github.ts";
import { getProfile, type PiProfile } from "./profile.ts";

const execFileAsync = promisify(execFile);

export type PrDraft = { title: string; body: string };

export type PublicationTarget = {
  profile: PiProfile;
  repo: string;
  url: string;
  branch: string;
  base: string;
  login: string;
  pr: string | null;
  review: boolean;
};

export type OpenPrInfo = {
  number: number;
  url: string;
  headRefOid: string;
  headRefName: string;
  baseRefName: string;
  headRepository?: { name?: string };
  headRepositoryOwner?: { login?: string };
  isCrossRepository: boolean;
};

export type PublishedPr = {
  url: string;
  number: number;
  checkHead: (readSignal: AbortSignal) => Promise<void>;
};

export type StartupPushResult =
  | { state: "confirmed"; observed: string }
  | { state: "rejected"; observed: string }
  | { state: "unknown"; observed: string }
  | { state: "changed"; observed: string; reason: string };

const PR_FIELDS =
  "number,url,headRefOid,headRefName,baseRefName,headRepository,headRepositoryOwner,isCrossRepository";

function parseSshPushUrl(url: string, profile: PiProfile): { repo: string; host: string; port?: string } | undefined {
  const match =
    /^(?:git@(github\.com|ddoghq\.github\.com):|ssh:\/\/git@(github\.com|ddoghq\.github\.com)(?::(22))?\/|ssh:\/\/git@(ssh\.github\.com):(443)\/)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(
      url.trim(),
    );
  if (!match) return undefined;
  const [, scpHost, sshHost, sshPort, altHost, altPort, repo] = match;
  const host = scpHost ?? sshHost ?? altHost;
  const owner = repo.split("/")[0] ?? "";
  if (host === "ddoghq.github.com" && (profile !== "work" || !isWorkGitHubOrg(owner))) return undefined;
  if (repo.split("/").some((p) => p === "." || p === "..")) return undefined;
  return { repo, host, port: sshPort ?? altPort };
}

export function createPublisher(
  cwd: string,
  profilePath: string | undefined,
  inheritedEnv: NodeJS.ProcessEnv,
  signal: AbortSignal,
  baseBranch?: string,
) {
  const profile = getProfile(inheritedEnv, profilePath);
  const env: NodeJS.ProcessEnv = { ...scrubbedGhEnv(inheritedEnv), GIT_TERMINAL_PROMPT: "0" };
  delete env.GH_DEBUG;
  delete env.GIT_SSH;
  delete env.GIT_SSH_COMMAND;

  const sshOptions = ["-oBatchMode=yes", "-oStrictHostKeyChecking=yes"];
  const gitEnv: NodeJS.ProcessEnv = {
    ...env,
    GIT_SSH_COMMAND: ["ssh", ...sshOptions].join(" "),
    GIT_SSH_VARIANT: "ssh",
  };
  const git = createGit(cwd, gitEnv);

  async function runBounded(
    bin: string,
    args: string[],
    vars: NodeJS.ProcessEnv,
    readSignal?: AbortSignal,
  ): Promise<string> {
    const { stdout } = await execFileAsync(bin, args, {
      cwd,
      env: vars,
      timeout: 30_000,
      signal: readSignal,
      killSignal: "SIGKILL",
      maxBuffer: 1024 * 1024,
    });
    return stdout.trim();
  }

  async function command(
    bin: string,
    args: string[],
    vars = env,
    readSignal?: AbortSignal,
  ): Promise<string> {
    signal.throwIfAborted();
    try {
      const stdout = await runBounded(bin, args, vars, readSignal);
      signal.throwIfAborted();
      return stdout;
    } catch {
      throw new Error(`${bin} ${args[0]} failed`);
    }
  }

  async function inspect() {
    const pushUrl = await command("git", ["remote", "get-url", "--push", "--all", "origin"], gitEnv);
    const push = parseSshPushUrl(pushUrl, profile);
    const fetchUrl = await command("git", ["remote", "get-url", "--all", "origin"], gitEnv);
    const fetchParsed = parseGitHubOwnerRepo(fetchUrl);
    if (!push || !fetchParsed || `${fetchParsed.owner}/${fetchParsed.repo}` !== push.repo) {
      throw new Error("Expected matching GitHub SSH origin and single push destination");
    }

    const { repo, host, port } = push;
    const owner = repo.split("/")[0] ?? "";
    const workOrg = isWorkGitHubOrg(owner);
    const branch = await command("git", ["symbolic-ref", "--short", "HEAD"], gitEnv);

    const login =
      profile === "work"
        ? selectGitHubLogin(owner)
        : (
            JSON.parse(await command("gh", ["auth", "status", "--json", "hosts"])) as {
              hosts: Record<string, Array<{ active: boolean; login?: string }>>;
            }
          ).hosts["github.com"]?.find((a) => a.active)?.login;
    if (typeof login !== "string" || !/^[\w-]+$/.test(login)) {
      throw new Error("Unknown GitHub login");
    }

    // Verify SSH key identity matches the expected GitHub login.
    try {
      await execFileAsync("ssh", [...sshOptions, "-T", ...(port ? ["-p", port] : []), `git@${host}`], {
        cwd,
        env,
        signal,
        timeout: 10_000,
        maxBuffer: 8192,
      });
      throw new Error();
    } catch (error) {
      const e = error as { code?: number; stderr?: string };
      if (
        e.code !== 1 ||
        !e.stderr
          ?.trim()
          .split("\n")
          .includes(`Hi ${login}! You've successfully authenticated, but GitHub does not provide shell access.`)
      ) {
        throw new Error(`Cannot verify SSH login for ${repo}`);
      }
    }

    const token = await command("gh", ["auth", "token", "--hostname", "github.com", "--user", login]);
    if (!token) throw new Error("Missing GitHub API credential");
    const ghEnv: NodeJS.ProcessEnv = { ...env, GH_TOKEN: token };
    const gh = (...args: string[]) => command("gh", args, ghEnv);

    const apiUser = JSON.parse(await gh("api", "user")) as { login?: string };
    if (apiUser.login !== login) throw new Error("Unexpected GitHub API login");

    const repoInfo = JSON.parse(await gh("api", `repos/${repo}`)) as {
      full_name?: string;
      fork?: boolean;
      default_branch?: string;
    };
    const defaultBranch = repoInfo.default_branch ?? "";
    if (repoInfo.full_name !== repo || repoInfo.fork !== false || !defaultBranch || isDefaultBranch(branch, defaultBranch)) {
      throw new Error("Unexpected publication repository or branch");
    }

    const base = baseBranch ?? defaultBranch;
    if (base === branch) throw new Error("GitHub PR base must differ from the feature branch");
    if (baseBranch !== undefined) {
      if (!base || base === "@" || base.startsWith("-")) throw new Error("Invalid GitHub PR base branch");
      await command("git", ["check-ref-format", `refs/heads/${base}`], gitEnv);
      await readBaseTip(base);
    }

    const rules = JSON.parse(await gh("api", `repos/${repo}/rules/branches/${encodeURIComponent(branch)}`)) as unknown;
    // deliberate: Allow only known non-branch rule types. GitHub still enforces push rules on push.
    if (
      !Array.isArray(rules) ||
      rules.some((rule) => rule?.type !== "repository_visibility" && rule?.type !== "file_path_restriction")
    ) {
      throw new Error("Cannot publish to protected branch");
    }

    const remote = async (reconcile = false): Promise<string> => {
      const args = ["ls-remote", "--heads", "origin", `refs/heads/${branch}`];
      const result = reconcile ? await runBounded("git", args, gitEnv) : await command("git", args, gitEnv);
      if (!result) return "absent";
      const [sha, ref] = result.split("\t");
      if (!isFullSha(sha) || ref !== `refs/heads/${branch}`) throw new Error("Unknown remote head");
      return sha;
    };

    const remoteHead = await remote();
    if (remoteHead !== "absent") {
      const branchInfo = JSON.parse(
        await gh("api", `repos/${repo}/branches/${encodeURIComponent(branch)}`),
      ) as { protected?: boolean };
      if (branchInfo.protected !== false) throw new Error("Protected branch");
    }

    const lookup = async (readSignal?: AbortSignal): Promise<OpenPrInfo | undefined> => {
      const prs = JSON.parse(
        await command(
          "gh",
          ["pr", "list", "--repo", repo, "--head", branch, "--state", "open", "--limit", "2", "--json", PR_FIELDS],
          ghEnv,
          readSignal,
        ),
      ) as OpenPrInfo[];
      if (!Array.isArray(prs)) throw new Error("Invalid PR response");
      if (prs.length === 0) return undefined;
      const [pr] = prs;
      if (
        prs.length !== 1 ||
        pr.isCrossRepository !== false ||
        `${pr.headRepositoryOwner?.login}/${pr.headRepository?.name}` !== repo ||
        pr.headRefName !== branch ||
        !Number.isSafeInteger(pr.number) ||
        pr.url !== `https://github.com/${repo}/pull/${pr.number}`
      ) {
        throw new Error("Conflicting PR target");
      }
      if (pr.baseRefName !== base) {
        throw new Error(`Conflicting PR target: PR base ${pr.baseRefName} differs from selected base ${base}`);
      }
      return pr;
    };

    const pr = await lookup();
    const target: PublicationTarget = {
      profile,
      repo,
      url: pushUrl,
      branch,
      base,
      login,
      pr: pr?.url ?? null,
      review: profile === "work" && workOrg,
    };
    return { target, gh, lookup, remote, remoteHead };
  }

  async function readBaseTip(branch: string): Promise<string> {
    const ref = `refs/heads/${branch}`;
    const [sha, name] = (await command("git", ["ls-remote", "--heads", "origin", ref], gitEnv)).split("\t");
    if (!isFullSha(sha) || name !== ref) throw new Error(`Cannot pin remote base ${ref}`);
    return sha;
  }

  async function pinBase(baseBranch: string): Promise<string> {
    const baseSha = await readBaseTip(baseBranch);
    await command(
      "git",
      ["fetch", "--no-tags", "--no-recurse-submodules", "--no-write-fetch-head", "--no-auto-maintenance", "origin", baseSha],
      gitEnv,
    );
    return baseSha;
  }

  async function pushStartup(
    approved: PublicationTarget,
    captured: string,
    sha: string,
    check: () => Promise<void>,
  ): Promise<StartupPushResult> {
    const { target, remote, lookup } = await inspect();
    if (JSON.stringify(target) !== JSON.stringify(approved)) {
      throw new Error("Publication target changed since confirmation");
    }
    const before = await remote();
    if (before !== captured) throw new Error(`Remote changed before push; observed ${before}`);
    await check();
    signal.throwIfAborted();

    const ref = `refs/heads/${target.branch}`;
    let rejected = false;
    try {
      await runBounded(
        "git",
        [
          "-c", "core.hooksPath=/dev/null",
          "-c", "remote.origin.mirror=false",
          "-c", "remote.origin.receivepack=git-receive-pack",
          "push", "--porcelain", "--no-follow-tags", "--recurse-submodules=no",
          `--force-with-lease=${ref}:${captured}`, "origin", `${sha}:${ref}`,
        ],
        gitEnv,
      );
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout;
      rejected = stdout?.split("\n").some((line) => line.startsWith(`!\t${sha}:${ref}\t[rejected] (stale info)`)) ?? false;
    }

    let observed: string;
    try {
      observed = await remote(true);
    } catch {
      return { state: "unknown", observed: "unknown" };
    }
    if (observed !== sha) return { state: rejected ? "rejected" : "unknown", observed };
    if (signal.aborted) return { state: "changed", observed, reason: "Canceled after the push" };
    if (target.pr) {
      try {
        const pr = await lookup();
        if (pr?.url !== target.pr || pr.headRefOid !== sha) throw new Error("PR head differs");
      } catch {
        return { state: "changed", observed, reason: "PR head not confirmed" };
      }
    }
    return { state: "confirmed", observed };
  }

  async function publish(
    approved: PublicationTarget,
    sha: string,
    check: () => Promise<void>,
    prepareDraft?: (baseTip: string, mergeBase: string, diff: string) => Promise<PrDraft>,
  ): Promise<PublishedPr> {
    let prUrl = approved.pr;
    let observed = "unknown";
    try {
      const confirmTarget = async () => {
        const current = await inspect();
        if (JSON.stringify(current.target) !== JSON.stringify(approved)) {
          throw new Error("Publication target changed since confirmation");
        }
        return current;
      };

      let checked = await confirmTarget();
      let draft: PrDraft | undefined;
      if (!approved.pr) {
        if (!prepareDraft) throw new Error("No draft generator provided for new PR");
        await check();
        const baseTip = await pinBase(approved.base);
        const mergeBase = await git.mergeBase(baseTip, sha);
        const diff = await git.diffBinary(mergeBase, sha, signal);
        await check();
        draft = await prepareDraft(baseTip, mergeBase, diff);
        await check();
        checked = await confirmTarget();
        await check();
      }

      const { target, gh, lookup, remote } = checked;
      if (!target.pr && !draft) throw new Error("Missing PR draft metadata");
      await check();

      try {
        await command(
          "git",
          [
            "-c", "core.hooksPath=/dev/null",
            "-c", "remote.origin.mirror=false",
            "-c", "remote.origin.receivepack=git-receive-pack",
            "push", "--no-follow-tags", "--recurse-submodules=no",
            "origin", `${sha}:refs/heads/${target.branch}`,
          ],
          gitEnv,
        );
      } catch {
        // Reconcile remote state below before deciding whether the push succeeded.
      }

      observed = await remote();
      if (observed !== sha) throw new Error("Push not confirmed");

      let pr = await lookup();
      if ((pr?.url ?? null) !== approved.pr) throw new Error("PR changed during publication");

      if (!pr) {
        await check();
        if (!draft) throw new Error("Missing PR draft metadata");
        try {
          await gh(
            "pr", "create",
            "--repo", target.repo,
            "--head", target.branch,
            "--base", target.base,
            "--draft",
            "--title", draft.title,
            "--body", draft.body,
          );
        } catch {
          // A timeout can follow successful creation; reconcile via lookup below.
        }
        pr = await lookup();
      }

      prUrl = pr?.url ?? prUrl;
      observed = await remote();
      if (!pr || observed !== sha || pr.headRefOid !== sha) {
        throw new Error("PR head not confirmed");
      }

      const { url, number } = pr;
      return {
        url,
        number,
        async checkHead(readSignal: AbortSignal) {
          const current = await lookup(readSignal);
          if (current?.url !== url || current.headRefOid !== sha) {
            throw new Error(`Published PR changed; observed head: ${current?.headRefOid ?? "unknown"}`);
          }
        },
      };
    } catch (error) {
      throw new Error(
        `Publication stopped: verified ${sha}; observed ${observed}; ${prUrl ?? `${approved.repo}:${approved.branch}`}; ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return { inspect, pinBase, pushStartup, publish };
}

export type Publisher = ReturnType<typeof createPublisher>;
