import { buildRexArgs, isRexId, matchesForegroundProcess, verifyLocalRexEndpoint, verifyLocalRexPeer } from "../_shared/rex.ts";
import { qualifiedId } from "../_shared/model.ts";
import * as fs from "node:fs";
import path from "node:path";
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

export function sessionInfo(dir: string, cwd: string, expected?: string) {
  const matches = fs.readdirSync(dir).filter((n) => n.endsWith(".jsonl"));
  if (matches.length !== 1) throw Error("Expected one saved Pi session in " + dir);
  const file = path.join(dir, matches[0]);
  const fd = fs.openSync(file, fs.constants.O_NOFOLLOW | fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  const models = new Set<string>();
  let session = "";
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.uid !== process.getuid?.() || st.mode & 0o077 || st.size > 32 * 1024 * 1024)
      throw Error("Unsafe or oversized saved session");
    const bytes = Buffer.alloc(st.size);
    if (fs.readSync(fd, bytes) !== bytes.length) throw Error("Session changed");
    for (const line of new TextDecoder("utf8", { fatal: true }).decode(bytes).trimEnd().split("\n")) {
      const row = JSON.parse(line);
      if (!session) {
        if (
          row.type !== "session" ||
          !/^[\w-]{1,128}$/.test(row.id ?? "") ||
          typeof row.id !== "string" ||
          row.parentSession ||
          fs.realpathSync(row.cwd) !== fs.realpathSync(cwd) ||
          (expected !== undefined && row.id !== expected)
        )
          throw Error("Saved session identity mismatch");
        session = row.id;
      } else if (row.type === "session") throw Error("Unexpected session header");
      if (row.type === "model_change" || (row.type === "message" && row.message.role === "assistant")) {
        const [provider, model] =
          row.type === "model_change" ? [row.provider, row.modelId] : [row.message.provider, row.message.model];
        if (![provider, model].every((v) => typeof v === "string" && v.trim())) throw Error("Unknown writer model");
        models.add(qualifiedId(provider, model));
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  if (!session || !models.size) throw Error("Unknown writer provenance");
  return { file, session, models: [...models] };
}

type Ownership = { session: string; anchor: string; block?: string; pid?: number };

function hasExit(value: unknown): boolean {
  return typeof value === "object" && value !== null && "exit_code" in value && Number.isSafeInteger(value.exit_code);
}
const MAX_EVENT_LINE_BYTES = 64 * 1024;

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
  // Read current status once in case the recovery pane started working before
  // the event stream connected (for example, verify recovery starts with a prompt).
  opts.readStatus().then(
    (stdout) => {
      if (stopped || sawEvent || streamClosed) return;
      try {
        if (isRootRecordWorking(JSON.parse(stdout))) report(true);
      } catch {
        // Ignore malformed initial status responses.
      }
    },
    () => {
      // Initial status read is best-effort.
    },
  );
  return () => {
    stopped = true;
    child?.stdout?.destroy();
    if (child && child.exitCode === null && child.signalCode === null) {
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore if the process already exited.
      }
    }
  };
}

export async function recovery(o: {
  cwd: string;
  env: NodeJS.ProcessEnv;
  rex?: string[];
  label?: string;
  argv: string[];
  signal: AbortSignal;
  owner: (state: Ownership | null) => void;
  manual: (command: string, display: boolean) => void;
  onStatus?: (working: boolean) => void;
}) {
  const { REX_SERVER, REX_SESSION: envSession, REX_BLOCK: anchor } = o.env;
  if (!REX_SERVER || !anchor) throw Error("Missing local Rex IDs");
  const endpoint = verifyLocalRexEndpoint(REX_SERVER);
  const [exe, ...prefix] = o.rex ?? ["rex"];
  const rexArgs = [...prefix, ...buildRexArgs([], { endpoint, validateEndpoint: false })];
  const rexOptions = { cwd: o.cwd, env: o.env, maxBuffer: 128 * 1024, killSignal: "SIGKILL" } as const;
  const runRex = promisify(execFile);
  const rex = async (...args: string[]) =>
    (await runRex(exe, [...rexArgs, ...args], { ...rexOptions, timeout: 5000 })).stdout;
  const command = o.argv.map((s) => "'" + s.replaceAll("'", "'\\''") + "'").join(" ");
  let session: string;
  try {
    const peer = verifyLocalRexPeer(JSON.parse(await rex("whoami", "--json")), endpoint, {
      session: envSession || undefined,
      block: anchor,
    });
    session = peer.session_id;
  } catch {
    o.manual("Recovery command in " + o.cwd + " (Rex " + (envSession || anchor) + " / " + anchor + "):\n" + command, true);
    throw Error("Rex peer or anchor mismatch");
  }
  const instructions = "Recovery command in " + o.cwd + " (Rex " + session + " / " + anchor + "):\n" + command;
  o.manual(instructions, false);
  const split = [
    "split",
    "--shell=none",
    "--keep-open",
    ...(o.label ? ["--label", o.label] : []),
    "-s",
    session,
    "-b",
    anchor,
    "-c",
    o.cwd,
    "--json",
    "--",
    ...o.argv,
  ];

  o.signal.throwIfAborted();
  const state: Ownership = { session, anchor };
  o.owner(state);
  let raw: string;
  try {
    raw = await rex(...split);
  } catch (e) {
    if (["ENOENT", "EACCES"].includes((e as NodeJS.ErrnoException).code ?? "")) {
      o.owner(null);
      o.manual(instructions, true);
    }
    throw e;
  }
  const created = JSON.parse(raw),
    block = created.block_ids?.[0];
  if (
    created.anchor_id !== anchor ||
    created.block_ids.length !== 1 ||
    !isRexId("block", block) ||
    block === anchor
  )
    throw Error("Uncertain recovery split");
  state.block = block;
  o.owner(state);
  const inspect = async () => JSON.parse(await rex("block", "call", "-s", session, "-b", block, "process"));
  const identity = (view: unknown): view is { child: { pid: number }; foreground: unknown; last_exit?: unknown } => {
    const v = view as { child?: { pid?: unknown }; foreground?: unknown } | null | undefined;
    return (
      typeof v?.child?.pid === "number" &&
      Number.isSafeInteger(v.child.pid) &&
      v.child.pid > 1 &&
      v.child.pid !== process.pid &&
      matchesForegroundProcess(v.foreground, { pid: v.child.pid, cwd: o.cwd, execPath: o.argv[0] })
    );
  };
  let view = await inspect();
  const deadline = Date.now() + 5000;
  while (!identity(view) && !view.last_exit && Date.now() < deadline && !o.signal.aborted) {
    await delay(100);
    view = await inspect();
  }
  if (!identity(view)) throw Error("Unverified recovery PID; inspect retained lock");
  const pid = (state.pid = view.child.pid);
  o.owner(state);
  const wait = async (bounded: boolean, signal?: AbortSignal) => {
    const args = [...rexArgs, "--timeout=5s", "wait", "-s", session, "--json", block];
    if (bounded) args.push("--for=5s");
    const task = runRex(exe, args, { ...rexOptions, encoding: "buffer", signal, timeout: bounded ? 7000 : 0 });
    const closed = new Promise<void>((resolve) => task.child.once("close", () => resolve()));
    let stdout: Buffer;
    try {
      ({ stdout } = await task);
    } catch (e) {
      // Rex can return Pi's nonzero status and still provide a valid exit record.
      if (typeof (e as { code?: unknown }).code !== "number") throw e;
      stdout = (e as { stdout: Buffer }).stdout;
    } finally {
      // execFile can reject on abort before the waiter closes. Do not inspect or signal Pi yet.
      await closed;
    }
    if (!hasExit(JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(stdout))))
      throw Error("Rex wait did not report a terminal exit code");
  };
  const retained = (reason: string) => Error("Cannot confirm recovery exit; lock retained: " + reason);
  const reconcile = async (reason: string) => {
    try {
      return await inspect();
    } catch {
      throw retained(reason + "; could not inspect the original Rex block");
    }
  };
  const observationFailure = async (bounded: boolean, signal?: AbortSignal) => {
    try {
      await wait(bounded, signal);
    } catch (e) {
      if (signal?.aborted) return "Rex wait canceled";
      if (e instanceof SyntaxError || e instanceof TypeError) return "Rex wait returned invalid exit JSON";
      return (e as NodeJS.ErrnoException).code ?? (e as Error).message;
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
  let failure: string | undefined;
  try {
    failure = o.signal.aborted ? "Run canceled" : await observationFailure(false, o.signal);
  } finally {
    stopWatching?.();
  }
  if (failure || o.signal.aborted) {
    let current = await reconcile(failure ?? "Run canceled");
    if (!hasExit(current?.last_exit)) {
      if (!o.signal.aborted) throw retained(failure ?? "Rex did not confirm exit");
      for (const sig of ["SIGTERM", "SIGKILL"] as const) {
        if (current?.child?.pid !== pid || !identity(current)) throw retained("Pi identity changed");
        try {
          process.kill(pid, sig);
        } catch (e) {
          // Pi can exit between inspection and signal delivery. Still require Rex exit evidence.
          if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e;
        }
        const waitFailure = await observationFailure(true);
        if (!waitFailure) break;
        current = await reconcile(waitFailure);
        if (hasExit(current?.last_exit)) break;
        if (sig === "SIGKILL") throw retained("Rex did not confirm exit after SIGKILL: " + waitFailure);
      }
    }
  }
  const listing = JSON.parse(await rex("block", "list", "-s", session, "--json"));
  if (listing.blocks.some((entry: { block_id: string }) => entry.block_id === block))
    await rex("block", "close", "-s", session, block);
  o.owner(null);
  o.signal.throwIfAborted();
}
