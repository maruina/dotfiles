import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import type { ModelChoice } from "../_shared/pi-child.ts";
import {
  buildRexArgs,
  isRexId,
  matchesForegroundProcess,
  verifyLocalRexEndpoint,
  verifyLocalRexPeer,
} from "../_shared/rex.ts";

const execFileAsync = promisify(execFile);
const MAX_EVENT_LINE_BYTES = 64 * 1024;

export type RecoveryOwnership = { session: string; anchor: string; block?: string; pid?: number };

export function buildRecoveryArgv(
  model: ModelChoice,
  args: string[],
  options?: { executable?: string; prefix?: string[]; agentDir?: string },
): string[] {
  // Use POSIX `env` to scrub GitHub tokens and mark the pane as a stage-runner child without Node --import hacks.
  const envArgs = ["env", "-u", "GH_TOKEN", "-u", "GITHUB_TOKEN", "-u", "PI_STAGE_RUNNER_STAGE", "PI_STAGE_RUNNER_CHILD=1"];
  if (options?.agentDir) envArgs.push(`PI_CODING_AGENT_DIR=${options.agentDir}`);
  const bin = options?.executable ?? "pi";
  return [
    ...envArgs,
    bin,
    ...(options?.prefix ?? []),
    "--provider",
    model.provider,
    "--model",
    model.id,
    "--thinking",
    model.thinking,
    ...args,
  ];
}

function hasExit(value: unknown): boolean {
  return typeof value === "object" && value !== null && "exit_code" in value && Number.isSafeInteger(value.exit_code);
}

export function parseRecoveryStatusEvent(line: string, blockId: string): boolean | undefined {
  let msg: unknown;
  try {
    msg = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (!msg || typeof msg !== "object") return undefined;
  const top = msg as { type?: unknown; payload?: { event?: unknown } };
  if (top.type !== "session_event") return undefined;
  const ev = top.payload?.event as
    | {
        type?: unknown;
        payload?: {
          block_id?: unknown;
          creator_name?: unknown;
          name?: unknown;
          payload?: { id?: unknown; record?: { state?: unknown }; ids?: unknown };
        };
      }
    | undefined;
  if (!ev || ev.type !== "block_event") return undefined;
  const bp = ev.payload;
  if (!bp || bp.block_id !== blockId || bp.creator_name !== "com.superlogical.terminal") return undefined;
  if (bp.name === "program_status_changed") {
    if (bp.payload?.id !== "") return undefined;
    return bp.payload?.record?.state === "working";
  }
  if (bp.name === "program_status_removed") {
    const ids = bp.payload?.ids;
    if (Array.isArray(ids) && ids.includes("")) return false;
  }
  return undefined;
}

export function isRootRecordWorking(response: unknown): boolean {
  if (!response || typeof response !== "object") return false;
  const records = (response as { records?: unknown }).records;
  if (!Array.isArray(records)) return false;
  return records.some(
    (r) =>
      r &&
      typeof r === "object" &&
      ((r as { id?: unknown }).id === undefined || (r as { id?: unknown }).id === "") &&
      (r as { state?: unknown }).state === "working",
  );
}

function watchBlockWorking(opts: {
  exe: string;
  rexArgs: string[];
  rexOptions: { cwd: string; env: NodeJS.ProcessEnv };
  session: string;
  block: string;
  onStatus: (working: boolean) => void;
  readStatus: () => Promise<string>;
}): () => void {
  let stopped = false;
  let sawEvent = false;
  let streamClosed = false;
  let lastWorking: boolean | undefined;

  const report = (working: boolean) => {
    if (stopped || working === lastWorking) return;
    lastWorking = working;
    try {
      opts.onStatus(working);
    } catch {
      // Status updates are advisory and must never interrupt recovery.
    }
  };

  let child: ChildProcess | undefined;
  try {
    child = spawn(opts.exe, [...opts.rexArgs, "--timeout=5s", "events", "-s", opts.session, "--json"], {
      cwd: opts.rexOptions.cwd,
      env: opts.rexOptions.env,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return () => {
      stopped = true;
    };
  }

  const onStreamEnd = () => {
    streamClosed = true;
    if (lastWorking) report(false);
  };
  child.on("error", onStreamEnd);
  child.on("close", onStreamEnd);

  let buf = "";
  let oversized = false;
  child.stdout?.setEncoding("utf8");
  child.stdout?.on("data", (chunk: string) => {
    if (stopped) return;
    let start = 0;
    while (start < chunk.length) {
      const nl = chunk.indexOf("\n", start);
      if (nl === -1) {
        if (!oversized) {
          buf += chunk.slice(start);
          if (Buffer.byteLength(buf, "utf8") > MAX_EVENT_LINE_BYTES) {
            buf = "";
            oversized = true;
          }
        }
        break;
      }
      const line = oversized ? "" : buf + chunk.slice(start, nl);
      buf = "";
      oversized = false;
      start = nl + 1;
      if (!line.trim()) continue;
      const working = parseRecoveryStatusEvent(line, opts.block);
      if (working !== undefined) {
        sawEvent = true;
        report(working);
      }
    }
  });

  opts.readStatus().then(
    (stdout) => {
      if (stopped || sawEvent || streamClosed) return;
      try {
        if (isRootRecordWorking(JSON.parse(stdout))) report(true);
      } catch {
        // Ignore malformed initial status.
      }
    },
    () => {},
  );

  return () => {
    stopped = true;
    child?.stdout?.destroy();
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Already exited.
      }
    }
  };
}

export async function openRecoveryPane(o: {
  cwd: string;
  env: NodeJS.ProcessEnv;
  rex?: string[];
  label?: string;
  argv: string[];
  signal: AbortSignal;
  onOwnership: (state: RecoveryOwnership | null) => void;
  onManualFallback?: (command: string) => void;
  onStatus?: (working: boolean) => void;
}): Promise<void> {
  const { REX_SERVER, REX_SESSION: envSession, REX_BLOCK: anchor } = o.env;
  if (!REX_SERVER || !anchor) throw new Error("Missing local Rex IDs");
  const endpoint = verifyLocalRexEndpoint(REX_SERVER);
  const [exe, ...prefix] = o.rex ?? ["rex"];
  const rexArgs = [...prefix, ...buildRexArgs([], { endpoint, validateEndpoint: false })];
  const rexOptions = { cwd: o.cwd, env: o.env, maxBuffer: 128 * 1024, killSignal: "SIGKILL" as const };
  const rex = async (...args: string[]) =>
    (await execFileAsync(exe, [...rexArgs, ...args], { ...rexOptions, timeout: 5_000 })).stdout;

  const command = o.argv.map((s) => "'" + s.replaceAll("'", "'\\''") + "'").join(" ");
  let session: string;
  try {
    const peer = verifyLocalRexPeer(JSON.parse(await rex("whoami", "--json")), endpoint, {
      session: envSession || undefined,
      block: anchor,
    });
    session = peer.session_id;
  } catch {
    o.onManualFallback?.(`Recovery command in ${o.cwd}:\n${command}`);
    throw new Error("Rex peer or anchor mismatch");
  }

  o.signal.throwIfAborted();
  const state: RecoveryOwnership = { session, anchor };
  o.onOwnership(state);

  let raw: string;
  try {
    raw = await rex(
      "split",
      "--shell=none",
      "--keep-open",
      ...(o.label ? ["--label", o.label] : []),
      "-s", session,
      "-b", anchor,
      "-c", o.cwd,
      "--json",
      "--",
      ...o.argv,
    );
  } catch (error) {
    if (["ENOENT", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) {
      o.onOwnership(null);
      o.onManualFallback?.(`Recovery command in ${o.cwd}:\n${command}`);
    }
    throw error;
  }

  const created = JSON.parse(raw) as { anchor_id?: string; block_ids?: string[] };
  const block = created.block_ids?.[0];
  if (created.anchor_id !== anchor || created.block_ids?.length !== 1 || !isRexId("block", block) || block === anchor) {
    throw new Error("Uncertain recovery split");
  }
  state.block = block;
  o.onOwnership(state);

  const inspect = async () => JSON.parse(await rex("block", "call", "-s", session, "-b", block, "process"));
  const hasPid = (view: unknown): view is { child: { pid: number }; foreground: unknown; last_exit?: unknown } => {
    const v = view as { child?: { pid?: unknown }; foreground?: unknown } | null | undefined;
    return (
      typeof v?.child?.pid === "number" &&
      Number.isSafeInteger(v.child.pid) &&
      v.child.pid > 1 &&
      v.child.pid !== process.pid &&
      (o.argv[0] === "env" || matchesForegroundProcess(v.foreground, { pid: v.child.pid, cwd: o.cwd, execPath: o.argv[0] }))
    );
  };

  let view = await inspect();
  const deadline = Date.now() + 5_000;
  while (!hasPid(view) && !view.last_exit && Date.now() < deadline && !o.signal.aborted) {
    await delay(100);
    view = await inspect();
  }
  if (!hasPid(view) && !view.last_exit) throw new Error("Unverified recovery PID; inspect retained lock");
  const pid = hasPid(view) ? view.child.pid : undefined;
  if (pid !== undefined) {
    state.pid = pid;
    o.onOwnership(state);
  }

  const wait = async (bounded: boolean, signal?: AbortSignal) => {
    const args = [...rexArgs, "--timeout=5s", "wait", "-s", session, "--json", block];
    if (bounded) args.push("--for=5s");
    const task = execFileAsync(exe, args, { ...rexOptions, encoding: "buffer", signal, timeout: bounded ? 7_000 : 0 });
    const closed = new Promise<void>((resolve) => task.child.once("close", () => resolve()));
    let stdout: Buffer;
    try {
      ({ stdout } = await task);
    } catch (e) {
      if (typeof (e as { code?: unknown }).code !== "number") throw e;
      stdout = (e as { stdout: Buffer }).stdout;
    } finally {
      await closed;
    }
    if (!hasExit(JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(stdout)))) {
      throw new Error("Rex wait did not report a terminal exit code");
    }
  };

  const stopWatching = o.onStatus
    ? watchBlockWorking({
        exe,
        rexArgs,
        rexOptions,
        session,
        block,
        onStatus: o.onStatus,
        readStatus: () => rex("block", "call", "-s", session, "-b", block, "program_status"),
      })
    : undefined;

  let waitError: string | undefined;
  try {
    if (o.signal.aborted) {
      waitError = "Run canceled";
    } else {
      try {
        await wait(false, o.signal);
      } catch (error) {
        waitError = o.signal.aborted
          ? "Rex wait canceled"
          : error instanceof Error
            ? error.message
            : String(error);
      }
    }
  } finally {
    stopWatching?.();
  }

  if (waitError || o.signal.aborted) {
    let current = await inspect();
    if (!hasExit(current?.last_exit)) {
      if (!o.signal.aborted || pid === undefined) {
        throw new Error(`Cannot confirm recovery exit; lock retained: ${waitError ?? "unknown"}`);
      }
      for (const sig of ["SIGTERM", "SIGKILL"] as const) {
        try {
          process.kill(pid, sig);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
        }
        try {
          await wait(true);
          break;
        } catch {
          current = await inspect();
          if (hasExit(current?.last_exit)) break;
          if (sig === "SIGKILL") throw new Error("Cannot confirm recovery exit after SIGKILL; lock retained");
        }
      }
    }
  }

  try {
    const listing = JSON.parse(await rex("block", "list", "-s", session, "--json")) as {
      blocks?: Array<{ block_id: string }>;
    };
    if (listing.blocks?.some((entry) => entry.block_id === block)) {
      await rex("block", "close", "-s", session, block);
    }
  } catch {
    // Best-effort pane close after exit is confirmed.
  }
  o.onOwnership(null);
  o.signal.throwIfAborted();
}
