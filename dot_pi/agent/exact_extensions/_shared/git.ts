import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type GitClient = {
  run: (args: string[], options?: { timeoutMs?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal }) => Promise<string>;
  head: () => Promise<string>;
  branch: () => Promise<string>;
  topLevel: () => Promise<string>;
  statusPorcelain: () => Promise<string>;
  isClean: () => Promise<boolean>;
  assertCleanBranch: (expectedBranch: string) => Promise<void>;
  isAncestor: (older: string, newer: string) => Promise<boolean>;
  mergeBase: (a: string, b: string) => Promise<string>;
  revParse: (rev: string) => Promise<string>;
  show: (rev: string) => Promise<string>;
  catFileType: (rev: string) => Promise<string>;
  diffCheck: (range: string) => Promise<void>;
  diffBinary: (from: string, to: string, signal?: AbortSignal) => Promise<string>;
  originDefaultBranch: (options?: { requireOrigin?: boolean }) => Promise<string>;
};

export function isObjectId(value: unknown): value is string {
  return typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);
}

export function isFullSha(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{40}$/.test(value);
}

export async function isCommitInFixRange(git: GitClient, prev: string, candidate: string, sha: string): Promise<boolean> {
  return sha !== prev &&
    (await git.catFileType(sha).catch(() => "")) === "commit" &&
    await git.isAncestor(prev, sha) &&
    await git.isAncestor(sha, candidate);
}

export function isDefaultBranch(branch: string, defaultBranch: string): boolean {
  return branch === "main" || branch === "master" || (defaultBranch !== "" && branch === defaultBranch);
}

export async function runGitAsync(
  cwd: string,
  args: string[],
  options?: { timeoutMs?: number; env?: NodeJS.ProcessEnv; signal?: AbortSignal; maxBuffer?: number },
): Promise<string> {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    env: options?.env,
    encoding: "utf8",
    timeout: options?.timeoutMs ?? 15_000,
    maxBuffer: options?.maxBuffer ?? 4 * 1024 * 1024,
    signal: options?.signal,
    killSignal: "SIGKILL",
  });
  return stdout.trimEnd();
}

export function createGit(cwd: string, env?: NodeJS.ProcessEnv): GitClient {
  const run: GitClient["run"] = (args, opts) =>
    runGitAsync(cwd, args, { ...opts, env: opts?.env ?? env });

  const head = () => run(["rev-parse", "HEAD"]);
  const branch = () => run(["symbolic-ref", "--short", "HEAD"]);
  const topLevel = () => run(["rev-parse", "--show-toplevel"]);
  const statusPorcelain = () => run(["status", "--porcelain=v1", "--untracked-files=all"]);
  const isClean = async () => (await statusPorcelain()) === "";

  const assertCleanBranch = async (expectedBranch: string) => {
    const [status, currentBranch] = await Promise.all([statusPorcelain(), branch()]);
    if (status || currentBranch !== expectedBranch) {
      throw new Error("Worktree is dirty or branch changed");
    }
  };

  const isAncestor = async (older: string, newer: string): Promise<boolean> => {
    try {
      await run(["merge-base", "--is-ancestor", older, newer]);
      return true;
    } catch {
      return false;
    }
  };

  const mergeBase = (a: string, b: string) => run(["merge-base", a, b]);
  const revParse = (rev: string) => run(["rev-parse", rev]);
  const show = (rev: string) => run(["show", rev]);
  const catFileType = (rev: string) => run(["cat-file", "-t", rev]);

  const diffCheck = async (range: string) => {
    try {
      await run(["diff", "--check", range]);
    } catch (error) {
      const stdout = (error as { stdout?: Buffer | string }).stdout?.toString("utf8").trim();
      throw new Error("git diff --check failed" + (stdout ? ": " + stdout.slice(0, 500) : ""));
    }
  };

  const diffBinary = async (from: string, to: string, signal?: AbortSignal): Promise<string> => {
    const { stdout } = await execFileAsync(
      "git",
      ["diff", "--no-ext-diff", "--no-textconv", "--binary", from, to],
      {
        cwd,
        env,
        timeout: 15_000,
        maxBuffer: 2 * 1024 * 1024,
        signal,
        encoding: "buffer",
        killSignal: "SIGKILL",
      },
    );
    return new TextDecoder("utf8", { fatal: true }).decode(stdout);
  };

  const originDefaultBranch = async ({ requireOrigin = false } = {}): Promise<string> => {
    try {
      return (await run(["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).replace(/^origin\//, "");
    } catch {
      const remotes = (await run(["remote"])).split("\n");
      if (requireOrigin || remotes.includes("origin")) {
        throw new Error("Cannot establish origin default branch");
      }
      return "";
    }
  };

  return {
    run,
    head,
    branch,
    topLevel,
    statusPorcelain,
    isClean,
    assertCleanBranch,
    isAncestor,
    mergeBase,
    revParse,
    show,
    catFileType,
    diffCheck,
    diffBinary,
    originDefaultBranch,
  };
}
