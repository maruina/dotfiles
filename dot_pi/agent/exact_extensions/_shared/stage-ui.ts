import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { qualifiedId } from "./model.ts";
import type { ModelChoice } from "./pi-child.ts";

export type Phase =
  | "startup"
  | "execute"
  | "simplify"
  | "verify"
  | "recovery"
  | "publish"
  | "review"
  | "fix"
  | "plan-review";
export type PlanSlice = { number: number; title: string };
export type TaskProgress = { done: number; total: number; next?: { number: number; title: string } };

export type EngineEvent =
  | { type: "run-start"; runId: string }
  | ({ type: "phase"; at: number; launch?: number; slice?: PlanSlice } & (
      | { phase: Exclude<Phase, "recovery"> }
      | { phase: "recovery"; message: string }
    ))
  | { type: "recovery-status"; working: boolean; message: string }
  | { type: "skills"; labels: string[] }
  | { type: "task-progress"; progress: TaskProgress | undefined }
  | { type: "published"; url: string; number: number; head: string }
  | { type: "checkpoint"; runId: string }
  | { type: "resume-unavailable"; reason: string }
  | { type: "message"; message: string };

export function sanitizeControlChars(text: string, maxLen?: number): string {
  const cleaned = text.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ");
  return maxLen !== undefined ? cleaned.slice(0, maxLen) : cleaned;
}

export function safeText(value: unknown, maxLen = 500): string {
  return String(value).replace(/[^\x20-\x7e]/g, "?").slice(0, maxLen);
}

function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

function truncateTitle(value: string): string {
  const chars = Array.from(value.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, "?"));
  return chars.length > 60 ? chars.slice(0, 59).join("") + "…" : chars.join("");
}

const phaseLabel = (phase: Phase) =>
  phase === "review" ? "Waiting for ARP review" : phase === "plan-review" ? "Reviewing plan" : phase;

export function phaseDisplay(
  widget: (lines: string[] | undefined) => void,
  append: (summary: string, prUrl?: string) => void,
  notify: (message: string) => void,
  now = () => performance.now(),
) {
  let warned = false;
  const present = (update: () => void) => {
    try {
      update();
    } catch {
      if (!warned) console.warn("Stage runner could not update the Pi display.");
      warned = true;
    }
  };
  const totals = new Map<Phase, number>();
  let active: Extract<EngineEvent, { type: "phase" }> | undefined;
  let label = "";
  let interval: ReturnType<typeof setInterval> | undefined;
  let skills = "";
  let taskRow = "";
  let prUrl: string | undefined;

  const freeze = (at: number) => {
    if (active) totals.set(active.phase, (totals.get(active.phase) ?? 0) + at - active.at);
  };
  const history = () => [...totals].map(([phase, ms]) => `${phaseLabel(phase)} ${formatDuration(ms)}`).join(" · ");
  const tick = () => {
    if (!active) return;
    const phaseRow = [`${label} · ${formatDuration(now() - active.at)}`, history()].filter(Boolean).join(" | ");
    present(() => widget([phaseRow, skills, taskRow].filter(Boolean)));
  };

  return {
    onEvent(event: EngineEvent) {
      switch (event.type) {
        case "run-start":
          present(() => append(`Run started: ${event.runId}`));
          return;
        case "checkpoint":
          present(() => append(`To resume: /stage-runner-resume ${event.runId}`));
          return;
        case "resume-unavailable":
          present(() => append(`Cannot resume: ${event.reason}`));
          return;
        case "published":
          prUrl = event.url;
          present(() => notify(`Published ${event.url} at ${event.head}`));
          return;
        case "message":
          present(() => notify(sanitizeControlChars(event.message)));
          return;
        case "recovery-status":
          return;
        case "skills":
          skills = event.labels.length ? `skills: ${event.labels.join(", ")}` : "";
          tick();
          return;
        case "task-progress": {
          if (active?.phase !== "execute") return;
          const progress = event.progress;
          taskRow = progress ? `${progress.done}/${progress.total} tasks committed` : "";
          if (progress?.next) {
            taskRow += ` · Next: Task ${progress.next.number} — ${truncateTitle(progress.next.title)}`;
          }
          tick();
          return;
        }
        case "phase": {
          freeze(event.at);
          active = event;
          taskRow = "";
          if (event.phase === "execute" && event.slice) {
            label = `execute slice ${event.slice.number}: ${truncateTitle(event.slice.title)}`;
          } else {
            label =
              event.launch === undefined
                ? phaseLabel(event.phase)
                : event.phase === "execute"
                  ? `execute slice ${event.launch}`
                  : `verify ${event.launch} of 3`;
          }
          tick();
          interval ??= setInterval(tick, 1000);
        }
      }
    },
    finish(outcome: string) {
      clearInterval(interval);
      freeze(now());
      try {
        append([outcome, history()].filter(Boolean).join(" | "), prUrl);
      } finally {
        present(() => widget(undefined));
      }
    },
  };
}

const PHASE_PROGRESS: Record<Exclude<Phase, "recovery">, number> = {
  startup: 5,
  execute: 30,
  simplify: 65,
  verify: 80,
  publish: 90,
  review: 95,
  fix: 75,
  "plan-review": 50,
};

function boundedUtf8(value: string, maxBytes: number): string {
  const sanitized = sanitizeControlChars(value);
  let bytes = 0;
  let end = 0;
  for (const ch of sanitized) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (bytes + chBytes > maxBytes) break;
    bytes += chBytes;
    end += ch.length;
  }
  return sanitized.slice(0, end);
}

function encodeOscText(value: string, maxBytes: number): string {
  return Buffer.from(boundedUtf8(value, maxBytes), "utf8").toString("base64");
}

function formatOsc7501(
  id: string,
  app: string,
  title: string,
  status: {
    state: "working" | "done" | "blocked" | "error" | "clear";
    kind?: "permission" | "question" | "auth";
    progress?: number;
    message?: string;
  },
): string {
  if (status.state === "clear") return `\x1b]7501;state=clear:id=${id}\x1b\\`;
  const pairs = [
    `state=${status.state}`,
    `id=${id}`,
    `app=${app}`,
    `title=${encodeOscText(title, 192)}`,
  ];
  if (status.state === "blocked" && status.kind) pairs.push(`kind=${status.kind}`);
  if (
    (status.state === "working" || status.state === "blocked") &&
    typeof status.progress === "number" &&
    Number.isInteger(status.progress) &&
    status.progress >= 0 &&
    status.progress <= 100
  ) {
    pairs.push(`progress=${status.progress}`);
  }
  if (status.message) pairs.push(`msg=${encodeOscText(status.message, 2048)}`);
  return `\x1b]7501;${pairs.join(":")}\x1b\\`;
}

export function rexActivity(
  write: (sequence: string) => void,
  identity = { id: "stage-runner", app: "pi-stage-runner", title: "Stage runner" },
) {
  let previous = "";
  let runId: string | undefined;

  const report = (status: Parameters<typeof formatOsc7501>[3]) => {
    if (process.env.PI_PROGRAM_STATUS === "0") return;
    if (runId && status.state !== "clear") {
      const suffix = ` [${runId}]`;
      status = { ...status, message: boundedUtf8(status.message ?? "", 2048 - Buffer.byteLength(suffix)) + suffix };
    }
    const sequence = formatOsc7501(identity.id, identity.app, identity.title, status);
    if (sequence === previous) return;
    try {
      write(sequence);
      previous = sequence;
    } catch {
      console.warn("Could not update Rex activity.");
    }
  };

  return {
    setRunId: (id?: string) => {
      runId = id;
    },
    phase: (phase: Exclude<Phase, "recovery">) =>
      report({ state: "working", message: phaseLabel(phase), progress: PHASE_PROGRESS[phase] }),
    working: (message: string, progress?: number) => report({ state: "working", message, progress }),
    recovery: (message: string) => report({ state: "blocked", kind: "question", message }),
    permission: (message: string) => report({ state: "blocked", kind: "permission", message }),
    end: (state: "done" | "error" | "clear", message?: string) => {
      report({ state, ...(message && (state === "done" || state === "error") ? { message } : {}) });
      runId = undefined;
    },
  };
}

export function trackPublishedPr(pi: ExtensionAPI, event: EngineEvent): void {
  if (event.type === "published") {
    pi.events?.emit("pr-status:track", { url: event.url });
  }
}

export type CommandContext = Parameters<Parameters<ExtensionAPI["registerCommand"]>[1]["handler"]>[1];

export function splitModelSpec(spec: string): { modelId: string; thinking: string } | undefined {
  const separator = spec.lastIndexOf(":");
  if (separator === -1) return undefined;
  const modelId = spec.slice(0, separator);
  const thinking = spec.slice(separator + 1);
  if (modelId.trim() && thinking.trim()) return { modelId, thinking };
  return undefined;
}

export function resolveModelSpec(
  ctx: CommandContext,
  flagName: string,
  spec: string,
  excluded: string[] = [],
): ModelChoice {
  const parsed = splitModelSpec(spec);
  if (!parsed) throw new Error(`--${flagName} requires <provider/model>:<thinking>`);
  const { modelId: targetId, thinking } = parsed;
  const model = ctx.scopedModels.find(({ model: m }) => qualifiedId(m.provider, m.id) === targetId)?.model;
  if (!model) throw new Error(`--${flagName} model ${targetId} is not scoped to this session`);
  if (excluded.includes(targetId)) {
    throw new Error(`--${flagName} model ${targetId} must be independent of the writer models`);
  }
  const supported = getSupportedThinkingLevels(model);
  if (!supported.some((level) => level === thinking)) {
    throw new Error(`--${flagName} thinking level ${thinking} is not supported by ${targetId}; use ${supported.join(", ")}`);
  }
  return { provider: model.provider, id: model.id, thinking };
}

export async function selectModel(
  ctx: CommandContext,
  signal: AbortSignal,
  label: string,
  excluded: string[] = [],
): Promise<ModelChoice | undefined> {
  signal.throwIfAborted();
  const available = ctx.scopedModels
    .map((entry) => entry.model)
    .filter((model) => !excluded.includes(qualifiedId(model.provider, model.id)));
  if (!available.length) throw new Error(`No eligible scoped model for ${label}`);
  const pick = await ctx.ui.select(
    `Select ${label} model`,
    [...new Set(available.map((model) => qualifiedId(model.provider, model.id)))],
    { signal },
  );
  if (!pick) return undefined;
  const model = available.find((m) => qualifiedId(m.provider, m.id) === pick)!;
  const thinking = await ctx.ui.select(
    `Select ${label} thinking level`,
    [...getSupportedThinkingLevels(model)],
    { signal },
  );
  if (!thinking) return undefined;
  return { provider: model.provider, id: model.id, thinking };
}
