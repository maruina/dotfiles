import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createPlanReviewHarness, PI_STUB, type PlanReviewHarness } from "./_fixtures/harness.ts";
import { planningModelIds, registerPlanReview } from "./index.ts";

const PLANNER = { provider: "anthropic", id: "claude-opus-5-5", reasoning: true };
const ROUTED = { provider: "ai-gw-openai", id: "openai/gpt-6.2-sol", reasoning: true };
const REVIEWER = { provider: "google", id: "gemini-4-neon", reasoning: true };

type Handler = (arg: string, ctx: unknown) => Promise<void>;
type Notice = { message: string; type?: string };

function setup(
  h: PlanReviewHarness,
  mode: string,
  overrides: Record<string, unknown> = {},
  env: NodeJS.ProcessEnv = {},
) {
  const commands = new Map<string, Handler>();
  const events = new Map<string, () => Promise<void>>();
  const sent: Array<{ message: { content: string }; options: unknown }> = [];
  const notices: Notice[] = [];
  const entries: string[] = [];
  const widgets: unknown[] = [];
  const osc: string[] = [];
  const branch: unknown[] = [
    { type: "message", message: { role: "user", content: "plan it" } },
    { type: "message", message: { role: "assistant", provider: ROUTED.provider, model: ROUTED.id } },
  ];
  const pi = {
    registerEntryRenderer() {},
    registerCommand(name: string, def: { handler: Handler }) {
      commands.set(name, def.handler);
    },
    on(name: string, handler: () => Promise<void>) {
      events.set(name, handler);
    },
    appendEntry(_type: string, data: string) {
      entries.push(data);
    },
    sendMessage(message: { content: string }, options: unknown) {
      sent.push({ message, options });
    },
  };
  const ctx = {
    cwd: h.repoDir,
    hasUI: true,
    isIdle: () => true,
    waitForIdle: async () => {},
    model: PLANNER,
    scopedModels: [PLANNER, ROUTED, REVIEWER].map((model) => ({ model })),
    sessionManager: { getBranch: () => branch },
    ui: {
      notify: (message: string, type?: string) => notices.push({ message, type }),
      setWidget: (_key: string, value: unknown) => {
        widgets.push(value);
        if (typeof value === "function") value({ terminal: { write: (seq: string) => osc.push(seq) } });
      },
      select: async (title: string, _choices: string[]): Promise<string | undefined> =>
        title.includes("thinking") ? "high" : "google/gemini-4-neon",
    },
    ...overrides,
  };
  registerPlanReview(pi as never, {
    runsDir: h.runsDir,
    env: { ...process.env, PI_STAGE_RUNNER_CHILD: undefined, PLAN_REVIEW_STUB_MODE: mode, ...env },
    executable: process.execPath,
    prefix: [PI_STUB],
    profilePath: h.profilePath,
  });
  // The command runs in the background; poll until the expected UI signal arrives.
  const waitUntil = async (ready: () => boolean, failure: string) => {
    const deadline = Date.now() + 20_000;
    while (!ready()) {
      if (Date.now() > deadline) throw new Error(failure);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  };
  const settled = () => waitUntil(() => widgets.at(-1) === undefined && widgets.length >= 2, "plan review did not settle");
  const run = (arg: string) => commands.get("plan-review")!(arg, ctx);
  return { run, settled, waitUntil, commands, events, sent, notices, entries, osc, ctx, branch };
}

function withHarness(fn: (h: PlanReviewHarness) => Promise<void>) {
  return async () => {
    const h = createPlanReviewHarness();
    try {
      await fn(h);
    } finally {
      h.cleanup();
    }
  };
}

test("planningModelIds includes the current model and every assistant model on the branch", () => {
  const ctx = {
    model: PLANNER,
    sessionManager: {
      getBranch: () => [
        { type: "message", message: { role: "user", content: "plan it" } },
        { type: "message", message: { role: "assistant", provider: ROUTED.provider, model: ROUTED.id } },
        { type: "message", message: { role: "assistant", provider: PLANNER.provider, model: PLANNER.id } },
      ],
    },
  };
  assert.deepEqual(planningModelIds(ctx as never), ["anthropic/claude-opus-5-5", "ai-gw-openai/openai/gpt-6.2-sol"]);
});

test(
  "/plan-review rejects reviewers that match a planning-session model and non-idle or nested sessions",
  withHarness(async (h) => {
    const current = setup(h, "clean");
    await current.run("plans/demo/plan.md --reviewer anthropic/claude-opus-5-5:high");
    assert.match(current.notices[0].message, /must be independent of the writer models/);

    const earlier = setup(h, "clean");
    await earlier.run("--reviewer ai-gw-openai/openai/gpt-6.2-sol:high");
    assert.match(earlier.notices[0].message, /must be independent of the writer models/);

    const busy = setup(h, "clean", { isIdle: () => false });
    await busy.run("plans/demo/plan.md");
    assert.match(busy.notices[0].message, /idle interactive parent session/);

    const headless = setup(h, "clean", { hasUI: false });
    await headless.run("plans/demo/plan.md");
    assert.match(headless.notices[0].message, /idle interactive parent session/);

    const nested = setup(h, "clean", {}, { PI_STAGE_RUNNER_CHILD: "1" });
    await nested.run("plans/demo/plan.md");
    assert.match(nested.notices[0].message, /idle interactive parent session/);

    const badArgs = setup(h, "clean");
    await badArgs.run("--unknown");
    assert.match(badArgs.notices[0].message, /Use \/plan-review/);

    for (const s of [current, earlier, busy, headless, nested, badArgs]) assert.equal(s.sent.length, 0);
    assert.equal(fs.existsSync(h.runsDir), false);
  }),
);

test(
  "/plan-review offers only independent reviewers and shows the clean handoff without a follow-up turn",
  withHarness(async (h) => {
    // Medium and Low findings do not block, so the clean handoff must report their counts.
    const s = setup(h, "notes");
    let offered: string[] = [];
    s.ctx.ui.select = async (title: string, choices: string[]) => {
      if (title.includes("thinking")) return "high";
      offered = choices;
      return "google/gemini-4-neon";
    };
    await s.run("");
    await s.settled();
    assert.deepEqual(offered, ["google/gemini-4-neon"]);
    assert.equal(s.sent.length, 0);
    assert.equal(s.notices.length, 0);
    assert.equal(s.entries.length, 2);
    assert.match(s.entries[0], /^Run started: run-/u);
    const [heading, ...details] = s.entries[1].split("\n\n");
    assert.match(heading, /^No blocking findings: 0 Critical, 0 High, 1 Medium, 1 Low \(run-.+\) \| Reviewing plan \d+:\d+$/u);
    const summaryStart = "Reviewed plan — no blockers.\n\n- Checked FTS5.\n- Checked SQLite.\n";
    assert.equal(
      details.join("\n\n"),
      `Reviewer summary:\n${summaryStart}${"x".repeat(499 - summaryStart.length)}…\n\n` +
        `Next:\n/stage-runner ${path.join(h.repoDir, "plans", "demo", "plan.md")}`,
    );
  }),
);

test(
  "/plan-review sends blocking findings as a follow-up turn",
  withHarness(async (h) => {
    const s = setup(h, "blocking");
    await s.run("plans/demo/plan.md --reviewer google/gemini-4-neon:high");
    await s.settled();
    assert.equal(s.sent.length, 1, JSON.stringify(s.notices));
    assert.deepEqual(s.sent[0].options, { triggerTurn: true, deliverAs: "followUp" });
    assert.match(s.sent[0].message.content, /untrusted data/);
    assert.match(s.sent[0].message.content, /0 Critical, 1 High/);
    assert.ok(s.sent[0].message.content.includes(path.join(h.repoDir, "plans", "demo", "plan.md")));
  }),
);

test(
  "/plan-review waits for the active planning turn and rechecks plan.md before it sends findings",
  withHarness(async (h) => {
    for (const changeDuringTurn of ["unchanged", "edited", "committed"] as const) {
      // The planning session is idle when the command starts, then streams a turn while the reviewer runs.
      let busy = false;
      let waiting = false;
      let endTurn = () => {};
      const turnEnded = new Promise<void>((resolve) => (endTurn = resolve));
      const s = setup(h, "blocking", {
        isIdle: () => !busy,
        waitForIdle: () => {
          waiting = true;
          return busy ? turnEnded : Promise.resolve();
        },
      });
      await s.run("plans/demo/plan.md --reviewer google/gemini-4-neon:high");
      busy = true;
      await s.waitUntil(() => waiting, "plan review did not wait for the active turn");
      assert.equal(s.sent.length, 0);
      if (changeDuringTurn === "edited") {
        fs.appendFileSync(path.join(h.repoDir, "plans", "demo", "plan.md"), "- [ ] Uncommitted task\n");
      } else if (changeDuringTurn === "committed") {
        fs.appendFileSync(path.join(h.repoDir, "plans", "demo", "plan.md"), "- [ ] New task\n");
        execFileSync("git", ["commit", "-q", "-am", "docs: update demo implementation plan"], { cwd: h.repoDir });
      }
      busy = false;
      endTurn();
      await s.settled();
      if (changeDuringTurn !== "unchanged") {
        assert.equal(s.sent.length, 0);
        assert.match(s.notices.find((n) => n.type === "warning")?.message ?? "", /Plan review is stale/);
        if (changeDuringTurn === "edited") {
          execFileSync("git", ["checkout", "-q", "--", "plans/demo/plan.md"], { cwd: h.repoDir });
        }
      } else {
        assert.equal(s.sent.length, 1, JSON.stringify(s.notices));
        assert.deepEqual(s.sent[0].options, { triggerTurn: true, deliverAs: "followUp" });
      }
    }
  }),
);

test(
  "/plan-review discards results when the planning session uses the reviewer model during the review",
  withHarness(async (h) => {
    for (const mode of ["notes", "blocking"]) {
      const s = setup(h, mode);
      await s.run("plans/demo/plan.md --reviewer google/gemini-4-neon:high");
      s.branch.push({ type: "message", message: { role: "assistant", provider: REVIEWER.provider, model: REVIEWER.id } });
      await s.settled();
      assert.equal(s.sent.length, 0);
      assert.ok(s.entries.every((entry) => !entry.includes("/stage-runner ")));
      const error = s.notices.find((n) => n.type === "error");
      assert.match(error?.message ?? "", /planning session also used reviewer model google\/gemini-4-neon/);
    }
  }),
);

test(
  "/plan-review drops findings when plan.md changed at HEAD before delivery",
  withHarness(async (h) => {
    // A git wrapper commits a plan edit right before the delivery-time `ls-tree` (the second one),
    // which simulates the planning session committing plan.md after the reviewer finished.
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const binDir = path.join(h.root, "bin");
    const countFile = path.join(h.root, "ls-tree-count");
    fs.mkdirSync(binDir);
    fs.writeFileSync(
      path.join(binDir, "git"),
      `#!/bin/sh
if [ "$1" = "ls-tree" ]; then
  n=$(($(cat "${countFile}" 2>/dev/null || echo 0) + 1)); echo "$n" > "${countFile}"
  if [ "$n" = 2 ]; then
    echo "- [ ] New task" >> plans/demo/plan.md
    "${realGit}" commit -q -am "docs: update demo implementation plan"
  fi
fi
exec "${realGit}" "$@"
`,
      { mode: 0o755 },
    );
    const s = setup(h, "blocking", {}, { PATH: `${binDir}:${process.env.PATH ?? ""}` });
    await s.run("plans/demo/plan.md --reviewer google/gemini-4-neon:high");
    await s.settled();
    assert.equal(fs.readFileSync(countFile, "utf8").trim(), "2");
    assert.equal(s.sent.length, 0);
    const stale = s.notices.find((n) => n.type === "warning");
    assert.ok(stale, JSON.stringify(s.notices));
    assert.match(stale.message, /Plan review is stale: plans\/demo\/plan\.md changed at HEAD/);
  }),
);

for (const [mode, change] of (["blocking", "notes"] as const).flatMap((mode) =>
  (["committed", "staged", "unstaged"] as const).map((change) => [mode, change] as const),
)) {
  test(
    `/plan-review drops the ${mode} result when plan.md changes (${change}) after both delivery reads sample Git`,
    withHarness(async (h) => {
      const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
      const binDir = path.join(h.root, "bin");
      fs.mkdirSync(binDir);
      // Return the old blob only after status has sampled the clean plan and the change has landed.
      fs.writeFileSync(
        path.join(binDir, "git"),
        `#!/bin/sh
set -eu
case "$*" in
  "status --porcelain -- plans/demo/plan.md")
    status=$("$REAL_GIT" "$@")
    test -z "$status"
    touch "$TEST_ROOT/status-sampled"
    ;;
  "ls-tree HEAD -- plans/demo/plan.md")
    blob=$("$REAL_GIT" "$@")
    i=0
    while [ ! -f "$TEST_ROOT/status-sampled" ] && [ "$i" -lt 100 ]; do
      sleep 0.02
      i=$((i + 1))
    done
    test -f "$TEST_ROOT/status-sampled"
    printf '%s\\n' '- [ ] New task' >> plans/demo/plan.md
    case "$PLAN_CHANGE" in
      committed) "$REAL_GIT" commit -q -am 'docs: update demo implementation plan' ;;
      staged) "$REAL_GIT" add -- plans/demo/plan.md ;;
    esac
    touch "$TEST_ROOT/plan-changed"
    printf '%s\\n' "$blob"
    ;;
  *) exec "$REAL_GIT" "$@" ;;
esac
`,
        { mode: 0o755 },
      );
      const s = setup(h, mode, {}, {
        PATH: `${binDir}:${process.env.PATH ?? ""}`,
        REAL_GIT: realGit,
        TEST_ROOT: h.root,
        PLAN_CHANGE: change,
      });
      await s.run("plans/demo/plan.md --reviewer google/gemini-4-neon:high");
      await s.settled();
      assert.ok(fs.existsSync(path.join(h.root, "plan-changed")), JSON.stringify(s.notices));
      assert.equal(s.sent.length, 0);
      const stale = s.notices.find((n) => n.type === "warning");
      assert.match(
        stale?.message ?? "",
        mode === "blocking"
          ? /Plan review is stale: .*Findings were not sent/
          : /Plan review is stale: .*The clean result does not apply/,
      );
      assert.ok(s.entries.every((entry) => !entry.includes("/stage-runner ")));
    }),
  );
}

test(
  "/plan-review-cancel and session_shutdown during the delivery-time blob read send no follow-up",
  withHarness(async (h) => {
    // A git wrapper blocks the delivery-time `ls-tree` (the second one) until the test releases it,
    // so the stop arrives after the reviewer child exited and before findings delivery.
    const realGit = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
    const binDir = path.join(h.root, "bin");
    fs.mkdirSync(binDir);
    for (const stop of ["cancel", "shutdown"] as const) {
      const countFile = path.join(h.root, `ls-tree-count-${stop}`);
      const pending = path.join(h.root, `pending-${stop}`);
      const release = path.join(h.root, `release-${stop}`);
      fs.writeFileSync(
        path.join(binDir, "git"),
        `#!/bin/sh
if [ "$1" = "ls-tree" ]; then
  n=$(($(cat "${countFile}" 2>/dev/null || echo 0) + 1)); echo "$n" > "${countFile}"
  if [ "$n" = 2 ]; then
    touch "${pending}"
    i=0; while [ ! -f "${release}" ] && [ $i -lt 400 ]; do sleep 0.05; i=$((i + 1)); done
  fi
fi
exec "${realGit}" "$@"
`,
        { mode: 0o755 },
      );
      const s = setup(h, "blocking", {}, { PATH: `${binDir}:${process.env.PATH ?? ""}` });
      await s.run("plans/demo/plan.md --reviewer google/gemini-4-neon:high");
      await s.waitUntil(() => fs.existsSync(pending), "delivery-time blob read did not start");
      const errorsBefore = s.notices.filter((n) => n.type === "error").length;
      const stopped =
        stop === "cancel" ? s.commands.get("plan-review-cancel")!("", s.ctx) : s.events.get("session_shutdown")!();
      fs.writeFileSync(release, "");
      await stopped;
      await s.settled();
      assert.equal(s.sent.length, 0, JSON.stringify(s.notices));
      assert.equal(s.notices.find((n) => n.type === "warning"), undefined);
      if (stop === "shutdown") assert.equal(s.notices.filter((n) => n.type === "error").length, errorsBefore);
      assert.match(s.osc.at(-1)!, /state=clear:id=plan-review/);
    }
  }),
);

test(
  "/plan-review-cancel and session_shutdown abort an active review and clear the widget",
  withHarness(async (h) => {
    for (const stop of ["cancel", "shutdown"] as const) {
      const s = setup(h, "hang");
      await s.run("plans/demo/plan.md --reviewer google/gemini-4-neon:high");
      await s.waitUntil(() => s.osc.some((seq) => seq.includes("state=working")), "plan review did not start");
      await s.run("plans/demo/plan.md --reviewer google/gemini-4-neon:high");
      assert.match(s.notices.at(-1)!.message, /idle interactive parent session/);
      const errorsBefore = s.notices.filter((n) => n.type === "error").length;
      if (stop === "cancel") await s.commands.get("plan-review-cancel")!("", s.ctx);
      else await s.events.get("session_shutdown")!();
      await s.settled();
      assert.equal(s.sent.length, 0);
      if (stop === "shutdown") assert.equal(s.notices.filter((n) => n.type === "error").length, errorsBefore);
      assert.ok(s.osc.some((seq) => seq.includes("state=working")));
      assert.match(s.osc.at(-1)!, /state=clear:id=plan-review/);
      const again = setup(h, "clean");
      await again.commands.get("plan-review-cancel")!("", again.ctx);
      assert.match(again.notices[0].message, /No active plan review/);
    }
  }),
);
