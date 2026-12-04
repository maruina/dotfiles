import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { validateHandoffPayload, type HandoffPayloadFor, type HandoffStage } from "./handoff.ts";
import { qualifiedId } from "./model.ts";
import { getProfile } from "./profile.ts";

export type ModelChoice = { provider: string; id: string; thinking: string };

export const DEFAULT_IDLE_MS = 10 * 60 * 1000;
export const DEFAULT_WALL_MS = 60 * 60 * 1000;

export function modelId(choice: ModelChoice): string {
  return qualifiedId(choice.provider, choice.id);
}

type ChildTelemetry = {
  sessionId: string;
  sessionFile: string | undefined;
  stderrTail: string;
  elapsedMs: number;
  turns: number;
  lastError?: string;
  transientError: boolean;
};

export class ChildRunError extends Error implements ChildTelemetry {
  readonly sessionId: string;
  readonly sessionFile: string | undefined;
  readonly stderrTail: string;
  readonly elapsedMs: number;
  readonly turns: number;
  readonly lastError?: string;
  readonly transientError: boolean;

  readonly resumable: boolean;

  constructor(message: string, telemetry: ChildTelemetry, resumable: boolean) {
    super(message);
    this.resumable = resumable;
    this.sessionId = telemetry.sessionId;
    this.sessionFile = telemetry.sessionFile;
    this.stderrTail = telemetry.stderrTail;
    this.elapsedMs = telemetry.elapsedMs;
    this.turns = telemetry.turns;
    this.lastError = telemetry.lastError;
    this.transientError = telemetry.transientError;
  }
}

export class WallTimeoutError extends ChildRunError {
  constructor(telemetry: ChildTelemetry, resumable: boolean) {
    super(`wall-clock timeout; session ${telemetry.sessionId || "unknown"}`, telemetry, resumable);
  }
}

export type ChildActivity = {
  turn: number;
  activeTool?: { name: string; startedAt: number };
  lastEventAt: number;
  lastError?: string;
  retrying?: { attempt: number; maxAttempts: number; delayMs: number };
};

export type ChildSpec<S extends HandoffStage = HandoffStage> = {
  cwd: string;
  model: ModelChoice;
  prompt: string;
  handoffStage?: S;
  sessionDir: string;
  resumeSessionFile?: string;
  extensions?: string[];
  tools?: string[];
  excludeTools?: string[];
  noSkills?: boolean;
  noPromptTemplates?: boolean;
  noContextFiles?: boolean;
  env?: NodeJS.ProcessEnv;
  executable?: string;
  prefix?: string[];
  idleMs?: number;
  wallMs?: number;
  signal: AbortSignal;
  onSkills?: (labels: string[]) => void;
  onTurnEnd?: () => void;
  onActivity?: (activity: ChildActivity) => void;
  now?: () => number;
};

export type ChildResult<S extends HandoffStage = HandoffStage> = ChildTelemetry & {
  handoff: S extends HandoffStage ? HandoffPayloadFor<S> | undefined : undefined;
  lastText: string;
};

function gatewayExtensionPath(env: NodeJS.ProcessEnv): string {
  return path.join(
    env.HOME ?? "",
    "go/src/github.com/DataDog/datadog-pi-packages/packages/dd-ai-gateway/extensions/dd-ai-gateway/index.ts",
  );
}

function costRouterExtensionPath(env: NodeJS.ProcessEnv): string {
  return path.join(
    env.HOME ?? "",
    "go/src/github.com/DataDog/datadog-pi-packages/packages/cost-router/extensions/cost-router/index.ts",
  );
}

export function providerExtensions(env: NodeJS.ProcessEnv, provider: string): string[] {
  if (provider !== "cost-router") return [];
  const file = costRouterExtensionPath(env);
  return fs.existsSync(file) ? [file] : [];
}

const sharedGuardrailExtensions = [
  path.resolve(import.meta.dirname, "../compute-guardrails.ts"),
  path.resolve(import.meta.dirname, "../context-kit/index.ts"),
];

export function workExtensions(env: NodeJS.ProcessEnv, includeGuardrails = false): string[] {
  const base = [
    gatewayExtensionPath(env),
    path.resolve(import.meta.dirname, "../pi-client-session-id/index.ts"),
  ];
  return includeGuardrails ? [...base, ...sharedGuardrailExtensions] : base;
}

export function stageChildExtensions(
  env: NodeJS.ProcessEnv,
  stage: HandoffStage,
  profilePath?: string,
): string[] {
  const profile = getProfile(env, profilePath);
  if (stage === "pr-draft") {
    return [
      ...(profile === "work" ? workExtensions(env, false) : []),
      path.resolve(import.meta.dirname, "./handoff.ts"),
    ];
  }
  const optional = [
    path.resolve(import.meta.dirname, "../user-context.ts"),
    path.resolve(import.meta.dirname, "../cost-optimization.ts"),
  ];
  if (
    stage === "execute" ||
    stage === "simplify" ||
    stage === "repair" ||
    stage === "verify" ||
    stage === "arp-fix" ||
    stage === "plan-review"
  ) {
    optional.push(path.resolve(import.meta.dirname, "../lsp/index.ts"));
  }
  return [
    ...(profile === "work" ? workExtensions(env, true) : sharedGuardrailExtensions),
    path.resolve(import.meta.dirname, "./handoff.ts"),
    ...optional.filter((file) => fs.existsSync(file)),
  ];
}

export function scrubChildEnv(baseEnv: NodeJS.ProcessEnv = process.env, restricted = false): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv, PI_STAGE_RUNNER_CHILD: "1" };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  delete env.PI_STAGE_RUNNER_STAGE;
  delete env.PI_STAGE_RUNNER_HANDOFF;
  if (restricted) {
    for (const key of Object.keys(env)) {
      if (
        !/^(HOME|USER|LOGNAME|PATH|TMPDIR|SHELL|LANG|LC_[A-Z_]+|PI_CODING_AGENT_DIR|PI_STAGE_RUNNER_CHILD|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|GOOGLE_API_KEY)$/.test(
          key,
        )
      ) {
        delete env[key];
      }
    }
  }
  return env;
}

export function findSessionFile(sessionDir: string, sessionId?: string): string | undefined {
  if (!fs.existsSync(sessionDir)) return undefined;
  const files = fs.readdirSync(sessionDir).filter((name) => name.endsWith(".jsonl"));
  if (files.length === 0) return undefined;
  if (!sessionId && files.length === 1) return path.join(sessionDir, files[0]);
  for (const name of files) {
    const file = path.join(sessionDir, name);
    try {
      const firstLine = fs.readFileSync(file, "utf8").split("\n", 1)[0];
      const header = JSON.parse(firstLine) as { type?: unknown; id?: unknown };
      if (header.type === "session" && (!sessionId || header.id === sessionId)) return file;
    } catch {
      continue;
    }
  }
  return undefined;
}

export function readSessionInfo(
  sessionDir: string,
  cwd: string,
  expectedSessionId?: string,
): { file: string; sessionId: string; models: string[] } {
  const file = findSessionFile(sessionDir, expectedSessionId);
  if (!file) throw new Error(`Expected saved Pi session in ${sessionDir}`);
  const raw = fs.readFileSync(file, "utf8").trimEnd();
  const models = new Set<string>();
  let sessionId = "";
  const canonicalCwd = fs.realpathSync(cwd);
  for (const line of raw.split("\n")) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as {
      type?: string;
      id?: string;
      cwd?: string;
      provider?: string;
      modelId?: string;
      message?: { role?: string; provider?: string; model?: string };
    };
    if (!sessionId) {
      if (
        row.type !== "session" ||
        typeof row.id !== "string" ||
        !row.id ||
        !row.cwd ||
        fs.realpathSync(row.cwd) !== canonicalCwd ||
        (expectedSessionId !== undefined && row.id !== expectedSessionId)
      ) {
        throw new Error("Saved session identity mismatch");
      }
      sessionId = row.id;
    }
    if (row.type === "model_change" && row.provider && row.modelId) {
      models.add(qualifiedId(row.provider, row.modelId));
    } else if (row.type === "message" && row.message?.role === "assistant" && row.message.provider && row.message.model) {
      models.add(qualifiedId(row.message.provider, row.message.model));
    }
  }
  if (!sessionId || models.size === 0) {
    throw new Error("Unknown writer provenance in saved session");
  }
  return { file, sessionId, models: [...models] };
}

export async function* parseNdjsonStream(source: AsyncIterable<Buffer> | Iterable<Buffer>): AsyncGenerator<Record<string, unknown>> {
  const decoder = new TextDecoder("utf8", { fatal: true });
  let chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of source) {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start);
      const slice = chunk.subarray(start, end < 0 ? chunk.length : end);
      size += slice.length;
      if (size > 16 * 1024 * 1024) throw new Error("Oversized Pi JSON event");
      chunks.push(slice);
      if (end < 0) break;
      const line = decoder.decode(Buffer.concat(chunks, size));
      chunks = [];
      size = 0;
      start = end + 1;
      if (!line.trim()) continue;
      const parsed: unknown = JSON.parse(line);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("Invalid Pi JSON event");
      }
      yield parsed as Record<string, unknown>;
    }
  }
  if (size > 0) throw new Error("Incomplete Pi JSON event");
}

function extractAssistantText(message: unknown): string {
  const content = (message as { content?: Array<{ type?: string; text?: string }> } | undefined)?.content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("\n")
    .trim();
}

export async function runChild<S extends HandoffStage>(spec: ChildSpec<S>): Promise<ChildResult<S>> {
  spec.signal.throwIfAborted();
  fs.mkdirSync(spec.sessionDir, { recursive: true, mode: 0o700 });

  const env = scrubChildEnv(spec.env ?? process.env, spec.handoffStage === "pr-draft");
  if (spec.handoffStage) {
    env.PI_STAGE_RUNNER_STAGE = spec.handoffStage;
  }

  const args: string[] = [
    ...(spec.prefix ?? []),
    "--mode",
    "json",
    "--session-dir",
    spec.sessionDir,
    ...(spec.resumeSessionFile ? ["--session", spec.resumeSessionFile] : []),
    "--provider",
    spec.model.provider,
    "--model",
    spec.model.id,
    "--thinking",
    spec.model.thinking,
    "--no-extensions",
    "--no-approve",
  ];
  if (spec.noSkills) args.push("--no-skills");
  if (spec.noPromptTemplates) args.push("--no-prompt-templates");
  if (spec.noContextFiles) args.push("--no-context-files");
  if (spec.tools?.length) args.push("--tools", spec.tools.join(","));
  if (spec.excludeTools?.length) args.push("--exclude-tools", spec.excludeTools.join(","));
  const extensions = new Set(spec.extensions ?? []);
  for (const ext of providerExtensions(env, spec.model.provider)) {
    extensions.add(ext);
  }
  for (const ext of extensions) {
    args.push("--extension", ext);
  }
  args.push(spec.prompt);

  const now = spec.now ?? (() => performance.now());
  const started = now();
  const child = spawn(spec.executable ?? "pi", args, {
    cwd: spec.cwd,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let spawnError: Error | undefined;
  const closed = new Promise<number | null>((resolve) => {
    child.once("error", (error) => { spawnError = error; });
    child.once("close", resolve);
  });

  let stopReason = "";
  let killTimer: NodeJS.Timeout | undefined;
  const stop = (reason: string) => {
    if (stopReason) return;
    stopReason = reason;
    child.kill("SIGTERM");
    killTimer = setTimeout(() => child.kill("SIGKILL"), 5_000);
  };

  const onAbort = () => stop("cancelled");
  const wallTimer = setTimeout(() => stop("wall-clock timeout"), spec.wallMs ?? DEFAULT_WALL_MS);
  const idleTimer = setTimeout(() => stop("inactivity timeout"), spec.idleMs ?? DEFAULT_IDLE_MS);
  spec.signal.addEventListener("abort", onAbort, { once: true });
  if (spec.signal.aborted) onAbort();

  let stderrBuf = Buffer.alloc(0);
  child.stderr.on("data", (chunk: Buffer) => {
    stderrBuf = Buffer.concat([stderrBuf, chunk]).subarray(-16_384);
  });

  let sessionId = "";
  let settled = false;
  let validStream = true;
  let turns = 0;
  let lastAssistant: unknown;
  let lastError: string | undefined;
  let retrying: ChildActivity["retrying"];
  let lastEventAt = started;
  let lastReportedAt = -Infinity;
  const tools = new Map<string, NonNullable<ChildActivity["activeTool"]>>();
  const report = () => {
    lastReportedAt = lastEventAt;
    spec.onActivity?.({ turn: turns, activeTool: tools.values().next().value, lastEventAt, lastError, retrying });
  };
  let capturedHandoff: HandoffPayloadFor<S> | undefined;
  const pendingReads = new Map<string, string>();
  const skillLabels = new Set<string>();

  try {
    const streamTask = (async () => {
      try {
        for await (const event of parseNdjsonStream(child.stdout)) {
          idleTimer.refresh();
          lastEventAt = now();
          let transition = true;
          if (!sessionId) {
            if (event.type !== "session" || typeof event.id !== "string" || !event.id) {
              throw new Error("Missing session header in Pi JSON stream");
            }
            sessionId = event.id;
          }

          if (event.type === "tool_execution_start") {
            if (typeof event.toolCallId === "string" && typeof event.toolName === "string") {
              tools.set(event.toolCallId, { name: event.toolName, startedAt: lastEventAt });
            }
            if (spec.onSkills && skillLabels.size < 16 && event.toolName === "read" && typeof event.toolCallId === "string") {
              const file = (event.args as { path?: unknown } | undefined)?.path;
              if (typeof file === "string" && path.basename(file) === "SKILL.md") {
                const label = path.basename(path.dirname(file));
                if (/^[a-z0-9][a-z0-9-]{0,63}$/.test(label)) {
                  pendingReads.set(createHash("sha256").update(event.toolCallId).digest("hex"), label);
                }
              }
            }
          } else if (event.type === "tool_execution_end") {
            if (typeof event.toolCallId === "string") tools.delete(event.toolCallId);
            if (spec.onSkills && event.toolName === "read" && typeof event.toolCallId === "string") {
              const key = createHash("sha256").update(event.toolCallId).digest("hex");
              const label = pendingReads.get(key);
              pendingReads.delete(key);
              if (label && event.isError === false && !skillLabels.has(label)) {
                skillLabels.add(label);
                spec.onSkills([...skillLabels]);
              }
            }
            if (spec.handoffStage && event.toolName === "submit_stage_handoff" && event.isError === false) {
              const details = (event.result as { details?: { stage?: unknown; payload?: unknown } } | undefined)?.details;
              if (details?.stage === spec.handoffStage && details.payload !== undefined) {
                capturedHandoff = validateHandoffPayload(details.payload, spec.handoffStage);
              }
            }
          } else if (event.type === "agent_start") {
            settled = false;
            lastAssistant = undefined;
          } else if (event.type === "message_end" && (event.message as { role?: unknown } | undefined)?.role === "assistant") {
            lastAssistant = event.message;
            const message = event.message as { stopReason?: unknown; errorMessage?: unknown };
            transition = message.stopReason === "error" && typeof message.errorMessage === "string";
            if (transition) lastError = String(message.errorMessage);
          } else if (event.type === "auto_retry_start") {
            const { attempt, maxAttempts, delayMs, errorMessage } = event;
            if (typeof attempt === "number" && typeof maxAttempts === "number" && typeof delayMs === "number") {
              retrying = { attempt, maxAttempts, delayMs };
            }
            if (typeof errorMessage === "string") lastError = errorMessage;
          } else if (event.type === "auto_retry_end") {
            retrying = undefined;
            if (event.success === true) lastError = undefined;
            else if (event.success === false && typeof event.finalError === "string") lastError = event.finalError;
          } else if (event.type === "agent_settled") {
            settled = event.aborted === false;
          } else if (event.type === "turn_start") {
            turns++;
          } else if (event.type !== "turn_end") {
            transition = false;
          }
          if (transition || lastEventAt - lastReportedAt >= 1_000) report();
          if (event.type === "turn_end") spec.onTurnEnd?.();
        }
      } catch (error) {
        validStream = false;
        stop(`Invalid Pi stream: ${error instanceof Error ? error.message : String(error)}`);
      }
    })();

    const [exitCode] = await Promise.all([closed, streamTask]);
    const sessionFile = findSessionFile(spec.sessionDir, sessionId || undefined);
    const stderrTail = stderrBuf.toString("utf8").trim();
    const telemetry = {
      sessionId,
      sessionFile,
      stderrTail,
      elapsedMs: now() - started,
      turns,
      lastError,
      // deliberate: Pi exposes text, not a transport error code. Prefer structured codes if Pi adds them.
      transientError: /\b(?:ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|fetch failed|connection error|429|5\d\d)\b/i.test(lastError ?? ""),
    };

    if (stopReason === "wall-clock timeout") {
      throw new WallTimeoutError(telemetry, exitCode === 143 && validStream && Boolean(sessionId));
    }
    if (stopReason || spawnError || exitCode !== 0 || !settled || !sessionId) {
      const detail = stopReason || spawnError?.message || `Pi exited with code ${exitCode} (settled=${settled})`;
      throw new ChildRunError(
        `${detail}; session ${sessionId || "unknown"}${stderrTail ? `; stderr: ${stderrTail.slice(-300)}` : ""}`,
        telemetry,
        validStream && Boolean(sessionId) && Boolean(sessionFile) && stopReason !== "cancelled" && stopReason !== "inactivity timeout",
      );
    }

    return {
      ...telemetry,
      handoff: capturedHandoff as ChildResult<S>["handoff"],
      lastText: extractAssistantText(lastAssistant),
    };
  } finally {
    clearTimeout(idleTimer);
    clearTimeout(wallTimer);
    clearTimeout(killTimer);
    spec.signal.removeEventListener("abort", onAbort);
    if (tools.size || retrying) {
      tools.clear();
      retrying = undefined;
      report();
    }
    if (skillLabels.size > 0) spec.onSkills?.([]);
  }
}
