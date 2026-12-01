import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { qualifiedId } from "../_shared/model.ts";
import { validateHandoffPayload, type HandoffStage } from "./_handoff.ts";
import { decode, privateFile, safe } from "./_lock.ts";

export type ReviewCall = { name: string; input: Record<string, string | number | boolean>; head: string };
export type ReviewClock = { now: () => number; sleep: (ms: number, signal: AbortSignal) => Promise<void> };
export type ArpCall = (call: ReviewCall, signal: AbortSignal, wallMs: number) => Promise<Record<string, unknown> | undefined>;

export type Stage = "execute" | "simplify" | "verify";
export type Choice = { provider: string; id: string; thinking: string };
export type Phase = Stage | "startup" | "recovery" | "publish" | "review" | "fix";
type PlanSlice = { number: number; title: string };
type TaskProgress = { done: number; total: number; next?: { number: number; title: string } };
export type RunnerEvent =
  | ({ type: "phase"; at: number; launch?: number; slice?: PlanSlice } & (
      { phase: Exclude<Phase, "recovery"> } | { phase: "recovery"; message: string }
    ))
  | { type: "recovery-status"; working: boolean; message: string }
  | { type: "skills"; labels: string[] }
  | { type: "task-progress"; progress: TaskProgress | undefined }
  | { type: "run-start"; runId: string }
  | { type: "resume-checkpoint"; runId: string }
  | { type: "resume-unavailable"; reason: string }
  | { type: "message"; message: string };
export type Options = {
  cwd: string;
  plan: string;
  root: string;
  models: Record<Stage, Choice>;
  signal: AbortSignal;
  onEvent: (event: RunnerEvent) => void;
  now?: () => number;
  profilePath?: string;
  reviewClock?: ReviewClock;
  arpCall?: ArpCall;
  confirm: (target: string, signal: AbortSignal) => Promise<boolean>;
  executable?: string;
  prefix?: string[];
  env?: NodeJS.ProcessEnv;
  rexCommand?: string[];
  notify?: (message: string) => void;
  approve?: (changes: string, signal: AbortSignal) => Promise<boolean>;
  idleMs?: number;
  wallMs?: number;
};

export function id(m: Choice): string {
  return qualifiedId(m.provider, m.id);
}

export function privatizeSessions(dir: string): void {
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) continue;
    let fd: number;
    try {
      fd = fs.openSync(path.join(dir, name), fs.constants.O_NOFOLLOW | fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ELOOP") continue;
      throw error;
    }
    try {
      const st = fs.fstatSync(fd);
      if (st.isFile() && st.uid === process.getuid?.() && (st.mode & 0o077)) {
        fs.fchmodSync(fd, 0o600);
      }
    } finally {
      fs.closeSync(fd);
    }
  }
}

function gatewayExtensionPath(env: NodeJS.ProcessEnv): string {
  return path.join(env.HOME ?? "", "go/src/github.com/DataDog/datadog-pi-packages/packages/dd-ai-gateway/extensions/dd-ai-gateway/index.ts");
}

export function workExtensions(env: NodeJS.ProcessEnv, includeWriterGuardrails = false): string[] {
  const base = [
    gatewayExtensionPath(env),
    path.resolve(import.meta.dirname, "../pi-client-session-id/index.ts"),
  ];
  if (!includeWriterGuardrails) return base;
  return [
    ...base,
    path.resolve(import.meta.dirname, "../compute-guardrails.ts"),
    path.resolve(import.meta.dirname, "../context-kit/index.ts"),
  ];
}

function optionalChildExtensions(stage: Stage | "startup-check" | "design-review" | "arp-fix"): string[] {
  const candidates = [
    path.resolve(import.meta.dirname, "../user-context.ts"),
    path.resolve(import.meta.dirname, "../cost-optimization.ts"),
  ];
  if (stage === "execute" || stage === "simplify" || stage === "verify" || stage === "arp-fix") {
    candidates.push(path.resolve(import.meta.dirname, "../lsp/index.ts"));
  }
  return candidates.filter((file) => fs.existsSync(file));
}

export function stageChildExtensions(
  env: NodeJS.ProcessEnv,
  stage: Stage | "startup-check" | "design-review" | "arp-fix",
): string[] {
  const core = [
    ...workExtensions(env, true),
    path.resolve(import.meta.dirname, "./_handoff.ts"),
  ];
  // deliberate: arp-fix is work-profile-only so core work extensions stay required unconditionally,
  // whereas multi-profile stages filter optional work extensions by presence on disk.
  const resolvedCore = stage === "arp-fix" ? core : core.filter((file) => fs.existsSync(file));
  return [...resolvedCore, ...optionalChildExtensions(stage)];
}

export async function* events(source: AsyncIterable<Buffer> | Iterable<Buffer>) {
  let chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of source) {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start),
        b = chunk.subarray(start, end < 0 ? chunk.length : end);
      size += b.length;
      if (size > 16 * 1024 * 1024) throw Error("Oversized Pi event");
      chunks.push(b);
      if (end < 0) break;
      const event = JSON.parse(decode(Buffer.concat(chunks, size)));
      if (!event || typeof event !== "object") throw Error("Invalid Pi event");
      yield event;
      chunks = [];
      size = 0;
      start = end + 1;
    }
  }
  if (size) throw Error("Incomplete Pi event");
}

export function validate(bytes: Buffer, stage: HandoffStage) {
  if (bytes.length > 65536) throw Error("Oversized handoff");
  return validateHandoffPayload(JSON.parse(decode(bytes)), stage);
}

export function handoff(file: string, stage: HandoffStage) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if ((st.mode & 0o777) !== 0o600) throw Error("Expected 0600 handoff");
    if (st.size > 65536) throw Error("Oversized handoff");
    if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid?.())
      throw Error("Handoff must be a private regular file");
    const buf = Buffer.alloc(65537);
    return validate(buf.subarray(0, fs.readSync(fd, buf)), stage);
  } finally {
    fs.closeSync(fd);
  }
}

export const DEFAULT_WALL_MS = 60 * 60 * 1000;
export class WallTimeout extends Error {
  readonly session: string;
  readonly resumable: boolean;
  constructor(session: string, resumable: boolean) {
    super("wall-clock timeout; session " + (session || "unknown"));
    this.session = session;
    this.resumable = resumable;
  }
}

export async function attempt(o: Pick<Options, "models" | "env" | "executable" | "prefix" | "cwd" | "idleMs" | "wallMs"> & Partial<Pick<Options, "onEvent">> & { onTurnEnd?: () => void }, stage: Stage | "startup-check" | "arp-fix" | "design-review", dir: string, prompt: string, signal: AbortSignal,
  drafting?: { extensions: string[]; accept: (message: unknown) => void }, handoffOut?: string, resume?: { file: string; session: string }) {
  signal.throwIfAborted();
  const extra: string[] = [];
  const sessions = resume ? path.dirname(resume.file) : path.join(dir, "sessions");
  if (!resume) fs.mkdirSync(sessions, { mode: 0o700 });
  const m = o.models[stage === "design-review" || stage === "startup-check" ? "verify" : stage === "arp-fix" ? "execute" : stage],
    started = Date.now();
  const env: NodeJS.ProcessEnv = { ...(o.env ?? process.env), PI_STAGE_RUNNER_CHILD: "1" };
  delete env.PI_STAGE_RUNNER_HANDOFF;
  delete env.PI_STAGE_RUNNER_STAGE;
  for (const key of ["PI_DESIGN_STAGE", "PI_DESIGN_HANDOFF", "PI_DESIGN_INPUT", "PI_DESIGN_BRIEF"]) delete env[key];
  if (handoffOut && !drafting) {
    env.PI_STAGE_RUNNER_HANDOFF = handoffOut;
    env.PI_STAGE_RUNNER_STAGE = stage;
  }
  if (drafting) {
    for (const key of Object.keys(env)) {
      if (!/^(HOME|USER|LOGNAME|PATH|TMPDIR|SHELL|LANG|LC_[A-Z_]+|PI_CODING_AGENT_DIR|PI_STAGE_RUNNER_CHILD|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY)$/.test(key)) delete env[key];
    }
    if (handoffOut) {
      env.PI_STAGE_RUNNER_HANDOFF = handoffOut;
      env.PI_STAGE_RUNNER_STAGE = "pr-draft";
    }
    extra.push("--no-extensions", "--no-approve", "--no-skills", "--no-prompt-templates", "--no-context-files",
      "--tools", "read", ...drafting.extensions.flatMap(file => ["--extension", file]));
  } else if (stage === "arp-fix") {
    extra.push("--no-extensions", "--no-approve",
      ...stageChildExtensions(env, "arp-fix").flatMap(ext => ["--extension", ext]),
      "--exclude-tools", "mcp__*,codemode,tool_search");
  } else {
    extra.push("--no-extensions", "--no-approve",
      ...stageChildExtensions(env, stage).flatMap(ext => ["--extension", ext]));
    if (stage === "verify" || stage === "startup-check") {
      extra.push("--exclude-tools", "write,edit");
    }
  }
  // Do not force umask 0077 on child Pi processes: their build/container tools (such as go build or
  // make dev-up) inherit umask and break when artifacts are 0700. Session files live under 0700 dirs
  // and are tightened to 0600 by privatizeSessions() after the child exits.
  const child = spawn(
    o.executable ?? "pi",
    [
      ...(o.prefix ?? []),
      "--mode",
      "json",
      "--session-dir",
      sessions,
      ...(resume ? ["--session", resume.file] : []),
      "--provider",
      m.provider,
      "--model",
      m.id,
      "--thinking",
      m.thinking,
      ...extra,
      prompt,
    ],
    {
      cwd: o.cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"] as const,
    },
  );
  const closed = new Promise<number | null>((resolve, reject) => {
    child.once("error", reject);
    child.once("close", resolve);
  });
  let stopping = "",
    kill: NodeJS.Timeout | undefined;
  function stop(reason: string) {
    if (stopping) return;
    stopping = reason;
    child.kill("SIGTERM");
    kill = setTimeout(() => child.kill("SIGKILL"), 5000);
  }
  const cancel = () => stop("cancelled");
  const wall = setTimeout(() => stop("wall-clock timeout"), o.wallMs ?? DEFAULT_WALL_MS);
  const idle = setTimeout(() => stop("inactivity timeout"), o.idleMs ?? 600000);
  signal.addEventListener("abort", cancel, { once: true });
  if (signal.aborted) cancel();
  let stderr = Buffer.alloc(0),
    session = "",
    settled = false,
    validStream = true,
    turn = 0;
  const pendingReads = new Map<string, string>();
  const labels = new Set<string>();
  let assistant: unknown;
  child.stderr.on("data", (chunk: Buffer) => {
    stderr = Buffer.concat([stderr, chunk]).subarray(-16384);
  });
  try {
    const stream = (async () => {
      try {
        for await (const e of events(child.stdout)) {
          idle.refresh();
          if (!session) {
            if (e.type !== "session" || typeof e.id !== "string" || !/^[a-zA-Z0-9-]{1,128}$/.test(e.id))
              throw Error("Missing session header");
            if (resume && e.id !== resume.session) throw Error("Resumed Pi session identity mismatch");
            session = e.id;
            privateFile(path.join(dir, "session-id"), session);
          }
          if (o.onEvent && labels.size < 16 && e.toolName === "read" && typeof e.toolCallId === "string" && e.toolCallId) {
            if (e.type === "tool_execution_start" && pendingReads.size < 256 && typeof e.args?.path === "string") {
              const file = e.args.path;
              const label = path.basename(path.dirname(file));
              if (path.basename(file) === "SKILL.md" && /^[a-z0-9][a-z0-9-]{0,63}$/.test(label))
                pendingReads.set(createHash("sha256").update(e.toolCallId).digest("hex"), label);
            } else if (e.type === "tool_execution_end") {
              const key = createHash("sha256").update(e.toolCallId).digest("hex");
              const label = pendingReads.get(key);
              pendingReads.delete(key);
              if (label && e.isError === false && !labels.has(label)) {
                labels.add(label);
                o.onEvent({ type: "skills", labels: [...labels] });
              }
            }
          }
          if (e.type === "agent_start") { settled = false; assistant = undefined; }
          if (e.type === "message_end" && e.message?.role === "assistant") assistant = e.message;
          if (e.type === "agent_settled") settled = e.aborted === false;
          if (e.type === "turn_start") turn++;
          if (e.type === "turn_end") o.onTurnEnd?.();
        }
      } catch (err) {
        validStream = false;
        stop("Invalid Pi stream: " + safe(String(err)));
      }
    })();
    const [code] = await Promise.all([closed, stream]);
    if (stopping === "wall-clock timeout") {
      // deliberate: Pi 1.7 exits 143 after SIGTERM disposal. Other exit outcomes require manual recovery.
      throw new WallTimeout(session, code === 143 && validStream && !!session);
    }
    if (stopping || code !== 0 || !settled || !session)
      throw Error((stopping || "Pi did not settle successfully; exit " + code) + "; session " + (session || "unknown"));
    signal.throwIfAborted();
    drafting?.accept(assistant);
    const content = (assistant as { content?: Array<{ type?: string; text?: string }> } | undefined)?.content;
    return Array.isArray(content)
      ? content.filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join("\n").trim()
      : "";
  } finally {
    if (labels.size) o.onEvent?.({ type: "skills", labels: [] });
    clearTimeout(idle);
    clearTimeout(wall);
    clearTimeout(kill);
    signal.removeEventListener("abort", cancel);
    privatizeSessions(sessions);
    privateFile(path.join(dir, "stderr"), stderr);
    privateFile(
      path.join(dir, "attempt.json"),
      JSON.stringify({ stage, model: m, session, elapsedMs: Date.now() - started, turn, settled, ...(stopping && { stopReason: stopping }) }),
    );
  }
}

export function paneArgv(o: Pick<Options, "env" | "prefix">, model: Choice, args: string[], managed: Record<string, string> = {}) {
  const agentDir = (o.env ?? process.env).PI_CODING_AGENT_DIR;
  const vars = { ...(agentDir ? { PI_CODING_AGENT_DIR: agentDir } : {}), PI_STAGE_RUNNER_CHILD: "1", ...managed };
  return [process.execPath, "--import", "data:text/javascript," + encodeURIComponent(
    "delete process.env.GH_TOKEN;delete process.env.GITHUB_TOKEN;delete process.env.PI_STAGE_RUNNER_HANDOFF;delete process.env.PI_STAGE_RUNNER_STAGE;delete process.env.PI_DESIGN_STAGE;delete process.env.PI_DESIGN_HANDOFF;delete process.env.PI_DESIGN_INPUT;delete process.env.PI_DESIGN_BRIEF;Object.assign(process.env," + JSON.stringify(vars) + ")"),
    ...(o.prefix ?? [process.argv[1]]), "--provider", model.provider, "--model", model.id, "--thinking", model.thinking, ...args];
}
