import path from "node:path";
import os from "node:os";
import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { VERSION, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text, type Terminal } from "@earendil-works/pi-tui";
import { execRexJson, verifyLocalRexEndpoint, verifyLocalRexPeer } from "../_shared/rex.ts";
import { parsePullRequestUrl } from "../_shared/github.ts";
import { qualifiedId } from "../_shared/model.ts";
import stageRunnerHandoff from "./_handoff.ts";
import { ArpOperatorError } from "./_arp.ts";
import { parseArpReviewArgs, runArpReview } from "./_arp-review.ts";
import { buildDesignBrief, createDesignWorktree, deriveDesignBranch, inspectDesignBranch } from "./_design.ts";
import { formatDoctorReport, runDoctor } from "./_doctor.ts";
import { handoff, type Choice, type Phase, type RunnerEvent } from "./_child.ts";
import { inspectResume, run, runDesign, runResume } from "./_runner.ts";
import type { ResumableStage } from "./_state.ts";

export function trackPublishedPr(pi: ExtensionAPI, event: RunnerEvent) {
  if (event.type !== "message" || !event.message.startsWith("Published ")) return;
  const token = event.message.slice("Published ".length).split(/\s+/, 1)[0];
  let url: string;
  try {
    ({ url } = parsePullRequestUrl(token));
  } catch {
    return;
  }
  pi.events?.emit("pr-status:track", { url });
}

function deadline(name: string, fallback: number) {
  const ms = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > 2147483647) throw Error("Invalid milliseconds in " + name);
  return ms;
}

async function checkRex(pi: ExtensionAPI) {
  const endpoint = verifyLocalRexEndpoint(process.env.REX_SERVER);
  const peer = await execRexJson(pi, ["whoami", "--json"], {
    timeoutSec: 5,
    execTimeoutMs: 5000,
    endpoint,
    validateEndpoint: false,
    errorMessage: "Cannot verify Rex identity",
  });
  verifyLocalRexPeer(peer, endpoint, {
    session: process.env.REX_SESSION || undefined,
    block: process.env.REX_BLOCK ?? "",
    minApiRevision: 18,
  });
}

function duration(ms: number) {
  const seconds = Math.floor(ms / 1000);
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function displayTitle(value: string) {
  const chars = Array.from(value.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, "?"));
  return chars.length > 60 ? chars.slice(0, 59).join("") + "…" : chars.join("");
}

const phaseLabel = (phase: Phase) => (phase === "review" ? "Waiting for ARP review" : phase);

export function phaseDisplay(
  widget: (lines: string[] | undefined) => void,
  append: (summary: string) => void,
  notify: (message: string) => void,
  now = () => performance.now(),
) {
  // A disposed UI must not stop the runner or interrupt its evidence writes.
  let warned = false;
  function present(update: () => void) {
    try {
      update();
    } catch {
      if (!warned) console.warn("Stage runner could not update the Pi display.");
      warned = true;
    }
  }
  const totals = new Map<Phase, number>();
  let active: Extract<RunnerEvent, { type: "phase" }> | undefined;
  let label = "";
  let interval: ReturnType<typeof setInterval> | undefined;
  function freeze(at: number) {
    if (active) totals.set(active.phase, (totals.get(active.phase) ?? 0) + at - active.at);
  }
  let skills = "";
  let taskRow = "";
  const history = () => [...totals].map(([phase, ms]) => phaseLabel(phase) + " " + duration(ms)).join(" · ");
  function tick() {
    if (!active) return;
    const { at } = active;
    const phaseRow = [`${label} · ${duration(now() - at)}`, history()].filter(Boolean).join(" | ");
    present(() => widget([phaseRow, skills, taskRow].filter(Boolean)));
  }
  return {
    onEvent(event: RunnerEvent) {
      if (event.type === "run-start" || event.type === "resume-checkpoint" || event.type === "resume-unavailable") {
        const summary = event.type === "run-start" ? `Run started: ${event.runId}`
          : event.type === "resume-checkpoint" ? `To resume: /stage-runner-resume ${event.runId}`
          : `Cannot resume: ${event.reason}`;
        present(() => append(summary));
        return;
      }
      if (event.type === "message") {
        present(() => notify(event.message.replace(/[\x00-\x1f\x7f-\x9f]/g, "?")));
        return;
      }
      if (event.type === "recovery-status") return;
      if (event.type === "skills") {
        skills = event.labels.length ? "skills: " + event.labels.join(", ") : "";
        tick();
        return;
      }
      if (event.type === "task-progress") {
        if (active?.phase !== "execute") return;
        const progress = event.progress;
        taskRow = progress ? `${progress.done}/${progress.total} tasks committed` : "";
        if (progress?.next) taskRow += ` · Next: Task ${progress.next.number} — ${displayTitle(progress.next.title)}`;
        tick();
        return;
      }
      freeze(event.at);
      active = event;
      taskRow = "";
      const { phase, launch, slice } = event;
      if (phase === "execute" && slice) {
        label = `execute slice ${slice.number}: ${displayTitle(slice.title)}`;
      } else {
        label = launch === undefined ? phaseLabel(phase) : phase === "execute" ? `execute slice ${launch}` : `verify ${launch} of 3`;
      }
      tick();
      interval ??= setInterval(tick, 1000);
    },
    finish(outcome: string) {
      clearInterval(interval);
      freeze(now());
      try {
        append([outcome, history()].filter(Boolean).join(" | "));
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
};

function boundedOsc7501Text(value: string, maxBytes: number): string {
  const sanitized = value.replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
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

function encodeOsc7501Text(value: string, maxBytes: number): string {
  return Buffer.from(boundedOsc7501Text(value, maxBytes), "utf8").toString("base64");
}

function formatStageRunnerStatus(status: {
  state: "working" | "done" | "blocked" | "error" | "clear";
  kind?: "permission" | "question" | "auth";
  progress?: number;
  message?: string;
  title?: string;
}): string {
  if (status.state === "clear") {
    return "\x1b]7501;state=clear:id=stage-runner\x1b\\";
  }
  const pairs = [
    `state=${status.state}`,
    "id=stage-runner",
    "app=pi-stage-runner",
    `title=${encodeOsc7501Text(status.title ?? "Stage runner", 192)}`,
  ];
  if (status.state === "blocked" && status.kind) {
    pairs.push(`kind=${status.kind}`);
  }
  if ((status.state === "working" || status.state === "blocked") &&
      typeof status.progress === "number" && Number.isInteger(status.progress) &&
      status.progress >= 0 && status.progress <= 100) {
    pairs.push(`progress=${status.progress}`);
  }
  if (status.message) {
    pairs.push(`msg=${encodeOsc7501Text(status.message, 2048)}`);
  }
  return `\x1b]7501;${pairs.join(":")}\x1b\\`;
}

export function rexActivity(write: (sequence: string) => void) {
  let previous = "";
  let runId: string | undefined;
  function report(status: Parameters<typeof formatStageRunnerStatus>[0]) {
    if (process.env.PI_PROGRAM_STATUS === "0") return;
    if (runId && status.state !== "clear") {
      const suffix = ` [${runId}]`;
      status = { ...status, message: boundedOsc7501Text(status.message ?? "", 2048 - Buffer.byteLength(suffix)) + suffix };
    }
    const sequence = formatStageRunnerStatus(status);
    if (sequence === previous) return;
    try {
      write(sequence);
      previous = sequence;
    } catch {
      console.warn("Stage runner could not update Rex activity.");
    }
  }
  return {
    setRunId: (id?: string) => { runId = id; },
    phase: (phase: Exclude<Phase, "recovery">) =>
      report({ state: "working", message: phaseLabel(phase), progress: PHASE_PROGRESS[phase] }),
    working: (message: string, progress?: number) =>
      report({ state: "working", message, progress }),
    recovery: (message: string) => report({ state: "blocked", kind: "question", message }),
    permission: (message: string) => report({ state: "blocked", kind: "permission", message }),
    end: (state: "done" | "error" | "clear", message?: string) => {
      report({ state, ...(message && (state === "done" || state === "error") ? { message } : {}) });
      runId = undefined;
    },
  };
}

type Command = Parameters<ExtensionAPI["registerCommand"]>[1]["handler"];
type CommandContext = Parameters<Command>[1];
type PlanStage = "execute" | "simplify" | "verify";
type StageOverrides = Partial<Record<PlanStage, string>>;

const modelSpec = "<provider/model>:<thinking>";
const stageFlags = ` [--execute ${modelSpec}] [--simplify ${modelSpec}] [--verify ${modelSpec}]`;
const planUsage = "/stage-runner <plan-path>" + stageFlags;
const resumeUsage = "/stage-runner-resume <run-id>" + stageFlags;

function* planCommandTokens(arg: string, invalid: (reason: string) => Error) {
  let token = "", quote = "", started = false;
  for (const char of arg) {
    if (quote) {
      if (char === quote) quote = "";
      else token += char;
    } else if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (/\s/.test(char)) {
      if (started) yield token;
      token = "";
      started = false;
    } else {
      started = true;
      token += char;
    }
  }
  if (quote) throw invalid("Unterminated quote");
  if (started) yield token;
}

function splitModelSpec(spec: string) {
  const separator = spec.lastIndexOf(":");
  if (separator === -1) return;
  const modelId = spec.slice(0, separator), thinking = spec.slice(separator + 1);
  if (modelId.trim() && thinking.trim()) return { modelId, thinking };
}

export function parsePlanCommandArgs(arg: string, usage: string) {
  const invalid = (reason: string) => Error(`${reason}. Usage: ${usage}`);
  const tokens = planCommandTokens(arg, invalid);
  const overrides: StageOverrides = {};
  let target: string | undefined;
  // deliberate: report the first argument error; collect errors if the command grows more flags.
  for (const token of tokens) {
    if (!token.startsWith("--")) {
      if (target !== undefined) throw invalid(`Unexpected argument: ${token}. Quote paths with spaces`);
      target = token;
      continue;
    }
    const equals = token.indexOf("=");
    const flag = equals === -1 ? token : token.slice(0, equals);
    const stage = flag.slice(2);
    if (stage !== "execute" && stage !== "simplify" && stage !== "verify") throw invalid(`Unknown flag: ${flag}`);
    if (overrides[stage] !== undefined) throw invalid(`Duplicate flag: ${flag}`);
    const value = equals === -1 ? tokens.next().value : token.slice(equals + 1);
    if (!value || value.startsWith("--")) throw invalid(`Missing value for ${flag}`);
    if (!splitModelSpec(value)) throw invalid(`${flag} requires ${modelSpec}`);
    overrides[stage] = value;
  }
  if (!target?.trim()) throw invalid("Missing target");
  return { target, overrides };
}

export function resolveStageChoice(ctx: CommandContext, stage: PlanStage, spec: string, excluded: string[]): Choice {
  const parsed = splitModelSpec(spec);
  if (!parsed) throw Error(`--${stage} requires ${modelSpec}`);
  const { modelId, thinking } = parsed;
  const model = ctx.scopedModels.find(({ model }) => qualifiedId(model.provider, model.id) === modelId)?.model;
  if (!model) throw Error(`--${stage} model ${modelId} is not scoped to this session`);
  if (excluded.includes(modelId)) throw Error(`--${stage} model ${modelId} must be independent of the writer models`);
  const supported = getSupportedThinkingLevels(model);
  if (!supported.some(level => level === thinking)) {
    throw Error(`--${stage} thinking level ${thinking} is not supported by ${modelId}; use ${supported.join(", ")}`);
  }
  return { provider: model.provider, id: model.id, thinking };
}

async function selectModel(ctx: CommandContext, signal: AbortSignal, stage: string, label = stage, excluded: string[] = []): Promise<Choice | undefined> {
  signal.throwIfAborted();
  const available = ctx.scopedModels.map(entry => entry.model)
    .filter(model => !excluded.includes(qualifiedId(model.provider, model.id)));
  if (!available.length) throw Error("No eligible scoped model for " + stage);
  const pick = await ctx.ui.select("Select " + label + " model",
    [...new Set(available.map(model => qualifiedId(model.provider, model.id)))], { signal });
  if (!pick) return;
  const model = available.find(model => qualifiedId(model.provider, model.id) === pick)!;
  const thinking = await ctx.ui.select("Select " + label + " thinking level", [...getSupportedThinkingLevels(model)], { signal });
  if (thinking) return { provider: model.provider, id: model.id, thinking };
}

export async function chooseStageModels(ctx: CommandContext, signal: AbortSignal, overrides: StageOverrides, writers: string[], resumeStage?: ResumableStage) {
  signal.throwIfAborted();
  const explicit = (stage: PlanStage, excluded: string[] = []) => {
    const spec = overrides[stage];
    if (spec !== undefined) return resolveStageChoice(ctx, stage, spec, excluded);
  };
  const writerId = ({ provider, id }: Choice) => qualifiedId(provider, id);
  const executeOverride = explicit("execute"), simplifyOverride = explicit("simplify");
  // Reject conflicts with known writers before asking for any missing stage choices.
  const excluded = [...writers];
  if (executeOverride) excluded.push(writerId(executeOverride));
  if (simplifyOverride && resumeStage !== "verify") excluded.push(writerId(simplifyOverride));
  const verifyOverride = explicit("verify", excluded);

  const execute = executeOverride ?? await selectModel(ctx, signal, "execute");
  if (!execute) return;
  const simplify = simplifyOverride ?? (resumeStage === "verify" ? execute : await selectModel(ctx, signal, "simplify"));
  if (!simplify) return;
  if (!executeOverride) excluded.push(writerId(execute));
  if (!simplifyOverride && resumeStage !== "verify") excluded.push(writerId(simplify));
  const verify = verifyOverride ? explicit("verify", excluded) : await selectModel(ctx, signal, "verify", "verify", excluded);
  if (verify) return { execute, simplify, verify };
}

export default function stageRunner(pi: ExtensionAPI) {
  const managedStage = process.env.PI_DESIGN_STAGE, managedFile = process.env.PI_DESIGN_HANDOFF;
  if (process.env.PI_STAGE_RUNNER_CHILD === "1" && managedFile && (managedStage === "design-draft" || managedStage === "design-plan")) {
    stageRunnerHandoff(pi);
    pi.on("agent_settled", (_, ctx) => {
      try { handoff(managedFile, managedStage); } catch { return; }
      ctx.shutdown();
    });
  }
  const entryType = "stage-runner-progress";
  pi.registerEntryRenderer<string>(entryType, (entry, _options, theme) =>
    new Text(entry.data?.startsWith("To resume: ")
      ? entry.data
      : `${theme.fg("accent", "Stage runner")} — ${entry.data ?? ""}`, 1, 0),
  );
  let active: AbortController | undefined, finished: Promise<void> | undefined, shuttingDown = false;
  const progress = (message: string) => {
    if (!shuttingDown) pi.appendEntry(entryType, message.replace(/[\x00-\x1f\x7f-\x9f]/g, "?"));
  };
  let terminal: Terminal | undefined;
  const activity = rexActivity(sequence => terminal?.write(sequence));
  pi.on("session_shutdown", async () => {
    shuttingDown = true;
    active?.abort();
    try {
      await finished;
    } finally {
      activity.end("clear");
      terminal = undefined;
    }
  });
  pi.registerCommand("stage-runner-cancel", {
    description: "Stop the current stage runner and preserve its work",
    handler: async (_, ctx) => {
      if (active) active.abort();
      else ctx.ui.notify("No active stage runner", "info");
    },
  });
  pi.registerCommand("stage-runner-doctor", {
    description: "Check Pi, Rex, models, worktree, signing, and GitHub readiness for stage-runner",
    handler: async (_, ctx) => {
      if (process.env.PI_STAGE_RUNNER_CHILD === "1" || !ctx.hasUI) {
        ctx.ui.notify("Use /stage-runner-doctor in an interactive parent session", "error");
        return;
      }
      const report = await runDoctor({
        cwd: ctx.cwd,
        root: path.join(os.homedir(), ".pi/agent/lifecycle-runs"),
        piVersion: VERSION,
        scopedModels: ctx.scopedModels.map((entry) => entry.model),
        checkRex: () => checkRex(pi),
      });
      ctx.ui.notify(formatDoctorReport(report), report.ok ? "info" : "warning");
    },
  });
  const root = path.join(os.homedir(), ".pi/agent/lifecycle-runs");
  function canStart(ctx: CommandContext, usage: string) {
    if (!active && process.env.PI_STAGE_RUNNER_CHILD !== "1" && ctx.hasUI) return true;
    ctx.ui.notify(`Use ${usage} in an idle interactive parent session`, "error");
    return false;
  }

  function runExclusive(ctx: CommandContext, displayPhases: boolean, fullErrors: boolean,
    work: (session: {
      signal: AbortSignal;
      startDisplay: () => void;
      onEvent: (event: RunnerEvent) => void;
      confirm: (title: string, target: string, signal: AbortSignal, message: string) => Promise<boolean>;
    }) => Promise<string | undefined>) {
    const controller = new AbortController();
    active = controller;
    const display = displayPhases ? phaseDisplay(lines => ctx.ui.setWidget(entryType, lines),
      summary => pi.appendEntry(entryType, summary), message => ctx.ui.notify(message, "info")) : undefined;
    let state: "clear" | "done" | "error" = "clear";
    let declined = false;
    let outcome = "Run canceled.";
    finished = work({
      signal: controller.signal,
      startDisplay: () => ctx.ui.setWidget(entryType, tui => {
        terminal = tui.terminal;
        return { render: () => [], invalidate() {} };
      }),
      confirm: async (title, target, signal, message) => {
        activity.permission(message);
        const accepted = await ctx.ui.confirm(title, target, { signal });
        declined = !accepted;
        return accepted;
      },
      onEvent: event => {
        trackPublishedPr(pi, event);
        if (event.type === "run-start") activity.setRunId(event.runId);
        else if (event.type === "phase") {
          if (event.phase === "recovery") activity.recovery(event.message);
          else activity.phase(event.phase);
        } else if (event.type === "recovery-status") {
          if (event.working) activity.working("Recovery in progress in the Recovery pane");
          else activity.recovery(event.message);
        }
        display?.onEvent(event);
      },
    }).then(result => {
      if (result === undefined) return;
      state = "done";
      outcome = result;
    }).catch(error => {
      state = controller.signal.aborted || declined ? "clear" : "error";
      outcome = state === "clear" ? "Run canceled." : "Run stopped. See the error notification for details.";
      if (shuttingDown) return;
      const reason = String(error).replace(/[^\x20-\x7e]/g, "?");
      ctx.ui.notify(fullErrors || error instanceof ArpOperatorError ? reason : reason.slice(0, 1024), "error");
    }).finally(() => {
      active = undefined;
      activity.end(state, outcome);
      if (display) display.finish(outcome.replace(/[\x00-\x1f\x7f-\x9f]/g, "?"));
      else {
        progress(outcome);
        ctx.ui.setWidget(entryType, undefined);
      }
    });
  }

  const sharedOptions = (ctx: CommandContext, signal: AbortSignal) => ({
    root, signal,
    idleMs: deadline("PI_STAGE_RUNNER_IDLE_MS", 600000),
    wallMs: deadline("PI_STAGE_RUNNER_WALL_MS", 3600000),
    notify: (message: string) => ctx.ui.notify(message, "warning"),
  });

  const handleDesignCommand: Command = async (arg, ctx) => {
    const designBrief = buildDesignBrief(arg, ctx.sessionManager?.getBranch?.() ?? []);
    if (!canStart(ctx, "/stage-runner-design [brief]")) return;
    if (!designBrief) {
      ctx.ui.notify("Provide a brief or start /stage-runner-design from an existing conversation", "error");
      return;
    }
    runExclusive(ctx, false, false, async ({ signal, startDisplay }) => {
      await checkRex(pi);
      startDisplay();
      const branchInfo = inspectDesignBranch(ctx.cwd);
      const author = await selectModel(ctx, signal, "execute", "author");
      if (!author) return;
      const reviewer = await selectModel(ctx, signal, "verify", "reviewer", [qualifiedId(author.provider, author.id)]);
      if (!reviewer) return;
      const shared = sharedOptions(ctx, signal);
      const designRecoveryMessage = "Resolve design review findings in the Rex pane";
      const designProgress = (message: string) => {
        if (message.startsWith("Starting design-draft")) activity.working("design-draft", 15);
        else if (message.startsWith("Starting design-review")) activity.working("design-review", 50);
        else if (message.startsWith("Resuming design reviewer")) activity.recovery(designRecoveryMessage);
        else if (message.startsWith("Starting design-plan")) activity.working("design-plan", 80);
        progress(message);
      };
      let designCwd = ctx.cwd;
      if (branchInfo.onDefault) {
        const branchName = deriveDesignBranch(branchInfo.root, arg, designBrief, pi.getSessionName?.(), branchInfo.defaultBranch);
        designProgress("Creating feature worktree " + branchName);
        designCwd = await createDesignWorktree(ctx.cwd, branchName, undefined, undefined, signal);
        designProgress("Using feature worktree " + designCwd);
      }
      designProgress("Run started.");
      const evidence = await runDesign({
        ...shared, cwd: designCwd, brief: designBrief, author, reviewer, progress: designProgress,
        onRecoveryStatus: (working) => {
          if (working) activity.working("Design review recovery in progress in the Rex pane");
          else activity.recovery(designRecoveryMessage);
        },
      });
      return "Run complete; evidence " + evidence;
    });
  };

  const handleArpReviewCommand: Command = async (arg, ctx) => {
    let args: ReturnType<typeof parseArpReviewArgs>;
    try { args = parseArpReviewArgs(arg); }
    catch (error) { ctx.ui.notify(String(error), "error"); return; }
    if (!canStart(ctx, "/arp-review [<pr-url>] [--max-heads <N>]")) return;
    runExclusive(ctx, true, true, async ({ signal, startDisplay, onEvent, confirm }) => {
      if (args.prUrl) pi.events?.emit("pr-status:track", { url: args.prUrl });
      startDisplay();
      const execute = await selectModel(ctx, signal, "execute", "ARP fix");
      if (!execute) return;
      const evidence = await runArpReview({
        ...sharedOptions(ctx, signal), ...args, cwd: ctx.cwd, models: { execute }, onEvent,
        confirm: (target, signal) => confirm("Start ARP review?", target, signal, "confirm ARP review"),
      });
      return "ARP complete - No issues found; evidence " + evidence;
    });
  };

  function runPlanCommand(ctx: CommandContext, title: string, overrides: StageOverrides, savedContext: () => { writers: string[]; nextStage?: ResumableStage },
    supervisePlan: (options: Omit<Parameters<typeof run>[0], "cwd" | "plan">) => Promise<string>) {
    runExclusive(ctx, true, false, async ({ signal, startDisplay, onEvent, confirm }) => {
      const { writers, nextStage } = savedContext();
      await checkRex(pi);
      startDisplay();
      const models = await chooseStageModels(ctx, signal, overrides, writers, nextStage);
      if (!models) return;
      const evidence = await supervisePlan({
        ...sharedOptions(ctx, signal), models, onEvent,
        confirm: (target, signal) => confirm(title, target, signal, "confirm"),
        approve: (changes, signal) => {
          activity.permission("approve");
          return ctx.ui.confirm("Accept recovered writer?", changes, { signal });
        },
      });
      return "Run complete; evidence " + evidence;
    });
  }

  function planCommandArgs(arg: string, ctx: CommandContext, usage: string) {
    try {
      const parsed = parsePlanCommandArgs(arg, usage);
      if (canStart(ctx, usage)) return parsed;
    } catch (error) {
      ctx.ui.notify(String(error).replace(/[^\x20-\x7e]/g, "?").slice(0, 1024), "error");
    }
  }

  const handlePlanCommand: Command = async (arg, ctx) => {
    const args = planCommandArgs(arg, ctx, planUsage);
    if (!args) return;
    runPlanCommand(ctx, "Start stage runner and publish?", args.overrides, () => ({ writers: [] }), options => {
      const plan = path.resolve(ctx.cwd, args.target);
      return run({ ...options, cwd: path.dirname(plan), plan });
    });
  };

  const handleResumeCommand: Command = async (arg, ctx) => {
    const args = planCommandArgs(arg, ctx, resumeUsage);
    if (!args) return;
    const resume = { cwd: ctx.cwd, root, runId: args.target };
    runPlanCommand(ctx, "Resume stage runner and publish?", args.overrides, () => {
      const { writers, simplifiedBy, nextStage } = inspectResume(resume);
      return { writers: simplifiedBy ? [...writers, simplifiedBy] : writers, nextStage };
    }, options => runResume({ ...options, ...resume }));
  };

  pi.registerCommand("stage-runner", {
    description: `Verify and publish an unstarted committed plan; check Agentic Review in the work profile. ${planUsage}`,
    handler: handlePlanCommand,
  });
  pi.registerCommand("stage-runner-resume", {
    description: `Resume an accepted checkpoint: ${resumeUsage}`,
    handler: handleResumeCommand,
  });
  pi.registerCommand("stage-runner-design", {
    description: "Design interactively, review independently, and plan in this worktree",
    handler: handleDesignCommand,
  });
  pi.registerCommand("arp-review", {
    description: "Run Agentic Review for an existing PR in the work profile",
    handler: handleArpReviewCommand,
  });
}
