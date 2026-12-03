import assert from "node:assert/strict";
import test from "node:test";
import { phaseDisplay, rexActivity, trackPublishedPr } from "../_shared/stage-ui.ts";
import { parsePlanCommandArgs } from "./index.ts";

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

test("phaseDisplay and rexActivity track phases, skills, task progress, and OSC 7501 records", () => {
  const widgets: Array<string[] | undefined> = [];
  const entries: string[] = [];
  const notes: string[] = [];
  let now = 1000;
  const display = phaseDisplay(
    (lines) => widgets.push(lines),
    (summary) => entries.push(summary),
    (msg) => notes.push(msg),
    () => now,
  );
  display.onEvent({ type: "run-start", runId: "run-1" });
  display.onEvent({ type: "phase", phase: "execute", at: 1000, launch: 1, slice: { number: 1, title: "Setup" } });
  display.onEvent({ type: "skills", labels: ["go-best-practices"] });
  display.onEvent({ type: "task-progress", progress: { done: 1, total: 2, next: { number: 2, title: "Tests" } } });
  now = 5000;
  display.finish("Run complete");
  assert.equal(entries[0], "Run started: run-1");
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
