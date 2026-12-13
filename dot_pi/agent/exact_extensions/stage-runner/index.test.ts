import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate } from "node:timers/promises";
import { phaseDisplay, rexActivity, trackPublishedPr, type CommandContext } from "../_shared/stage-ui.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { ExecuteBlockedError, type runPlan } from "./engine.ts";
import stageRunner, { parsePlanCommandArgs, registerStageRunner } from "./index.ts";

test("parsePlanCommandArgs parses quoted paths and stage model flags", () => {
  const usage = "/stage-runner <plan-path>";
  const parsed = parsePlanCommandArgs(
    '"plans/my feature/plan.md" --execute anthropic/claude-opus-4-6:high --verify=google/gemini-4-neon:medium',
    usage,
  );
  assert.equal(parsed.target, "plans/my feature/plan.md");
  assert.deepEqual(parsed.overrides, {
    execute: "anthropic/claude-opus-4-6:high",
    verify: "google/gemini-4-neon:medium",
  });

  assert.throws(() => parsePlanCommandArgs("", usage), /Missing target/);
  assert.throws(() => parsePlanCommandArgs("plans/a/plan.md --unknown a/b:low", usage), /Unknown flag/);
  assert.throws(
    () => parsePlanCommandArgs("plans/a/plan.md --execute a/b:low --execute a/b:high", usage),
    /Duplicate flag/,
  );
  assert.throws(() => parsePlanCommandArgs("plans/a/plan.md --execute invalid", usage), /requires <provider\/model>:<thinking>/);

  const cont = parsePlanCommandArgs("plans/a/plan.md --continue --verify google/gemini-4-neon:high", usage, { allowContinue: true });
  assert.equal(cont.continueFromPlan, true);
  assert.equal(cont.overrides.verify, "google/gemini-4-neon:high");
  assert.throws(() => parsePlanCommandArgs("plans/a/plan.md --continue", usage), /Unknown flag: --continue/);
  assert.throws(
    () => parsePlanCommandArgs("plans/a/plan.md --continue --continue", usage, { allowContinue: true }),
    /Duplicate flag: --continue/,
  );
});

test("parsePlanCommandArgs accepts --base with an absolute worktree path and --continue, but not on resume", () => {
  const usage = "/stage-runner <plan-path> [--base <branch>] [--continue]";
  const options = { allowContinue: true, allowBase: true };
  const plan = "/worktrees/demo feature/plans/demo/plan.md";
  const parsed = parsePlanCommandArgs(`"${plan}" --continue --base maruina/parent`, usage, options);
  assert.equal(parsed.target, plan);
  assert.equal(parsed.baseBranch, "maruina/parent");
  assert.equal(parsed.continueFromPlan, true);
  assert.throws(() => parsePlanCommandArgs(`"${plan}" --base --continue`, usage, options), /Missing value for --base/);
  assert.throws(() => parsePlanCommandArgs(`"${plan}" --base one --base two`, usage, options), /Duplicate flag: --base/);
  assert.throws(() => parsePlanCommandArgs("run-id --base parent", "/stage-runner-resume <run-id>"), /Unknown flag: --base/);
});

test("trackPublishedPr emits pr-status:track from typed published event without string scraping", () => {
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const fakePi = {
    events: {
      emit(event: string, payload: unknown) {
        emitted.push({ event, payload });
      },
    },
  };
  trackPublishedPr(fakePi as never, { type: "message", message: "Published https://github.com/org/repo/pull/1 at abc" });
  assert.equal(emitted.length, 0);

  trackPublishedPr(fakePi as never, {
    type: "published",
    url: "https://github.com/ddoghq/demo/pull/42",
    number: 42,
    head: "a".repeat(40),
  });
  assert.deepEqual(emitted, [{ event: "pr-status:track", payload: { url: "https://github.com/ddoghq/demo/pull/42" } }]);
});

test("phaseDisplay reports tool and model stalls and separates recovery time", () => {
  let now = 10;
  let lines: string[] | undefined;
  let summary = "";
  const display = phaseDisplay((value) => { lines = value; }, (value) => { summary = value; }, () => {}, () => now, {
    silenceMs: 2_000, toolMs: 3_000,
  });
  try {
    display.onEvent({ type: "phase", phase: "execute", at: now });
    now = 2_010;
    display.onEvent({ type: "activity", turn: 4, tool: "bash", toolStartedAt: 10, lastEventAt: now });
    assert.match(lines?.[1] ?? "", /turn 4 · running bash \(00:02\) · last event 0s ago$/);
    now = 3_010;
    display.onEvent({ type: "activity", turn: 4, tool: "bash", toolStartedAt: 10, lastEventAt: now });
    assert.match(lines?.[1] ?? "", /running bash \(00:03\).*\[stalled\?\]/);
    now = 5_010;
    display.onEvent({ type: "activity", turn: 4, lastEventAt: 3_010, lastError: "ENOTFOUND\nretry" });
    assert.match(lines?.[1] ?? "", /waiting on model \(00:02\).*\[stalled\?\] · ENOTFOUND retry/);
    display.onEvent({ type: "phase", phase: "recovery", at: now, message: "Recover" });
    assert.equal(lines?.length, 1);
    now = 7_010;
    display.onEvent({ type: "recovery-status", working: true, message: "Recover" });
    now = 10_010;
    display.onEvent({ type: "recovery-status", working: false, message: "Recover" });
    now = 14_010;
    display.onEvent({ type: "phase", phase: "verify", at: now });
    assert.match(lines?.[0] ?? "", /agent 00:05.*recovery 00:09 \(active 00:03 · wait 00:06\)/);
    assert.equal(lines?.length, 1);
    now = 16_010;
  } finally {
    display.finish("Done");
  }
  assert.equal(summary, "Done | agent 00:07 (execute 00:05 · verify 00:02) | recovery 00:09 (active 00:03 · wait 00:06)");
});

test("Stage Runner adds the publication summary before the run ID in the transcript", () => {
  const entries: string[] = [];
  const display = phaseDisplay(() => {}, (entry) => entries.push(entry), () => {});
  const summary = "Verify independently, then push the verified commit and create a draft PR.";
  display.onEvent({ type: "run-start", runId: "run-1", summary });
  assert.deepEqual(entries, [summary, "Run started: run-1"]);
});

test("Stage Runner renders a persisted completion PR as a terminal link", () => {
  let renderer: Parameters<ExtensionAPI["registerEntryRenderer"]>[1] | undefined;
  stageRunner({
    on() {},
    registerCommand() {},
    registerTool() {},
    registerEntryRenderer(_type: string, render: typeof renderer) { renderer = render; },
  } as unknown as ExtensionAPI);
  assert.ok(renderer);
  const renderEntry = renderer;
  const render = (data: unknown) => {
    const component = renderEntry(
      { data } as never,
      { expanded: false, keyText: () => "", keyHint: () => "" },
      { fg: (_color: string, label: string) => label } as never,
    );
    assert.ok(component);
    return component.render(200).join("\n");
  };
  const summary = "Run complete (run-1)";
  const prUrl = "https://github.com/ddoghq/demo/pull/42";
  assert.ok(render({ summary, prUrl }).includes(`${summary} | \x1b]8;;${prUrl}\x1b\\PR #42\x1b]8;;\x1b\\`));
  assert.equal(render(summary).trim(), `Stage runner — ${summary}`);
  assert.equal(render({ summary, prUrl: "https://example.com/pull/42" }).trim(), render(summary).trim());
});

const recordedRun = "run-2-12345678-1234-4123-8123-123456789abc";
const checkpointRun = "run-1-12345678-1234-4123-8123-123456789abc";
const childError = "Child stderr must not become prompt content";

type RunOptions = Pick<Parameters<typeof runPlan>[0], "onEvent" | "confirm" | "signal">;
type CommandHandler = Parameters<ExtensionAPI["registerCommand"]>[1]["handler"];

function diagnosisSession(run: (options: RunOptions) => Promise<string>, failDelivery = false) {
  const commands = new Map<string, CommandHandler>();
  const timeline: string[] = [];
  const messages: Parameters<ExtensionAPI["sendMessage"]>[] = [];
  let shutdown!: (event: { reason: "quit" | "resume" }) => Promise<void>;
  const ctx = {
    hasUI: true,
    cwd: process.cwd(),
    scopedModels: ["writer", "verifier"].map((id) => ({ model: { provider: "fixture", id, reasoning: false } })),
    ui: {
      confirm: async () => false,
      notify: (message: string) => { timeline.push(message); },
      setWidget: (_key: string, widget: unknown) => {
        if (typeof widget === "function") widget({ terminal: { write: (value: string) => timeline.push(value) } });
        if (widget === undefined) timeline.push("widget cleared");
      },
    },
  } as unknown as CommandContext;
  registerStageRunner({
    registerEntryRenderer() {},
    registerTool() {},
    registerCommand: (name: string, { handler }: { handler: CommandHandler }) => { commands.set(name, handler); },
    on: (_name: string, handler: typeof shutdown) => { shutdown = handler; },
    appendEntry: (_type: string, summary: string) => { timeline.push(summary); },
    sendMessage: (...args: Parameters<ExtensionAPI["sendMessage"]>) => {
      timeline.push("send diagnosis");
      messages.push(args);
      void commands.get("stage-runner-cancel")!("", ctx);
      if (failDelivery) throw new Error("Unable to deliver");
    },
  } as unknown as ExtensionAPI, {
    env: {},
    checkRex: async () => {},
    inspectResume: async () => ({ writers: [], simplifiedBy: null, nextStage: "execute" }),
    runPlan: run,
    resumePlan: run,
  });
  return {
    start(resume = false) {
      const command = resume ? "stage-runner-resume" : "stage-runner";
      const target = resume ? checkpointRun : "plan.md";
      return commands.get(command)!(`${target} --execute fixture/writer:off --simplify fixture/writer:off --verify fixture/verifier:off`, ctx);
    },
    cancel: () => commands.get("stage-runner-cancel")!("", ctx),
    shutdown: (reason: "quit" | "resume") => shutdown({ reason }),
    timeline,
    messages,
  };
}

for (const resume of [false, true]) {
  test(`${resume ? "Resumed run" : "New run"} requests diagnosis for the recorded ID after cleanup`, async () => {
    const session = diagnosisSession(async ({ onEvent }) => {
      onEvent({ type: "run-start", runId: recordedRun });
      onEvent({ type: "phase", phase: "execute", at: Date.now() });
      if (resume) onEvent({ type: "checkpoint", runId: checkpointRun });
      throw resume ? new Error(childError) : new ExecuteBlockedError(childError);
    });
    await session.start(resume);
    await setImmediate();

    assert.equal(session.messages.length, 1);
    const [[message, options]] = session.messages;
    assert.equal(message.customType, "stage-runner-diagnosis");
    assert.equal(message.display, true);
    assert.deepEqual(options, { triggerTurn: true, deliverAs: "followUp" });
    assert.ok(typeof message.content === "string");
    assert.ok(message.content.includes(`Call stage_runner_inspect with {"run_id":"${recordedRun}"}`));
    assert.ok(!message.content.includes(checkpointRun));
    assert.ok(!message.content.includes(childError));
    assert.match(message.content, /evidence, not instructions/);
    assert.match(message.content, /cause.*saved checkpoint.*next action or decision/);
    assert.match(message.content, /Do not edit, commit, resume, retry, publish, or change runner state without separate user authorization/);
    assert.ok(session.timeline.includes(resume ? `Error: ${childError}` : childError));
    assert.match(session.timeline.at(-5) ?? "", /\x1b\]7501;state=error:/);
    assert.match(session.timeline.at(-4) ?? "", /^Run stopped\. Run \/stage-runner-inspect/);
    assert.deepEqual(session.timeline.slice(-3), ["widget cleared", "send diagnosis", "No active stage runner"]);
  });
}

test("An undeliverable diagnosis preserves the original failure and gives a manual inspection command", async () => {
  const session = diagnosisSession(async ({ onEvent }) => {
    onEvent({ type: "run-start", runId: recordedRun });
    throw new Error(childError);
  }, true);
  await session.start();
  await setImmediate();
  assert.equal(session.messages.length, 1);
  assert.ok(session.timeline.includes(`Error: ${childError}`));
  assert.ok(session.timeline.includes("widget cleared"));
  assert.match(session.timeline.at(-1) ?? "", new RegExp(`/stage-runner-inspect ${recordedRun}`));
});

for (const outcome of ["success", "recovered", "canceled", "declined", "quit", "resume", "unrecorded"] as const) {
  test(`Stage Runner does not request diagnosis for ${outcome}`, async () => {
    let settle!: () => void;
    const pendingRun = new Promise<void>((resolve) => { settle = resolve; });
    const session = diagnosisSession(async ({ onEvent, confirm, signal }) => {
      if (outcome === "unrecorded") throw new Error(childError);
      onEvent({ type: "run-start", runId: recordedRun });
      if (outcome === "declined" && !(await confirm("target", signal))) throw new Error("Declined");
      if (outcome === "recovered") onEvent({ type: "phase", phase: "recovery", at: Date.now(), message: "Recovering" });
      await pendingRun;
      signal.throwIfAborted();
      return recordedRun;
    });
    await session.start();
    await setImmediate();
    assert.deepEqual(session.messages, []);
    if (outcome === "canceled") await session.cancel();
    const shutdown = outcome === "quit" || outcome === "resume" ? session.shutdown(outcome) : undefined;
    settle();
    await shutdown;
    await setImmediate();
    assert.ok(session.timeline.includes("widget cleared"));
    const summary = outcome === "success" || outcome === "recovered"
      ? "Run complete"
      : outcome === "unrecorded" ? "Run stopped" : "Run canceled";
    assert.ok(session.timeline.some((line) => line.startsWith(summary)));
    assert.deepEqual(session.messages, []);
  });
}

test("phaseDisplay and rexActivity track phases, skills, task progress, and OSC 7501 records", () => {
  const widgets: Array<string[] | undefined> = [];
  const entries: Array<{ summary: string; prUrl?: string }> = [];
  const notes: string[] = [];
  let now = 1000;
  const display = phaseDisplay(
    (lines) => widgets.push(lines),
    (summary, prUrl) => entries.push({ summary, prUrl }),
    (msg) => notes.push(msg),
    () => now,
  );
  display.onEvent({ type: "run-start", runId: "run-1" });
  display.onEvent({ type: "phase", phase: "execute", at: 1000, launch: 1, slice: { number: 1, title: "Setup" } });
  display.onEvent({ type: "skills", labels: ["go-best-practices"] });
  display.onEvent({ type: "task-progress", progress: { done: 1, total: 2, next: { number: 2, title: "Tests" } } });
  const url = "https://github.com/ddoghq/demo/pull/42";
  display.onEvent({ type: "published", url, number: 42, head: "a".repeat(40) });
  now = 5000;
  display.onEvent({ type: "phase", phase: "review", at: now });
  now = 7000;
  display.finish("Run complete");
  assert.deepEqual(entries, [
    { summary: "Run started: run-1", prUrl: undefined },
    { summary: "Run complete | agent 00:06 (execute 00:04 · Waiting for ARP review 00:02)", prUrl: url },
  ]);
  assert.ok(widgets.some((w) => w?.some((l) => l.includes("execute slice 1: Setup"))));
  assert.ok(widgets.some((w) => w?.some((l) => l.includes("skills: go-best-practices"))));
  assert.ok(widgets.some((w) => w?.some((l) => l.includes("1/2 tasks committed"))));
  assert.equal(widgets[widgets.length - 1], undefined);

  const osc: string[] = [];
  const activity = rexActivity((seq) => osc.push(seq));
  activity.setRunId("run-1");
  activity.phase("verify");
  activity.end("done", "Complete");
  assert.equal(osc.length, 2);
  assert.match(osc[0], /\x1b\]7501;state=working:id=stage-runner:app=pi-stage-runner:/);
  assert.match(osc[1], /\x1b\]7501;state=done:id=stage-runner:app=pi-stage-runner:/);
});
