import os from "node:os";
import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text, type Terminal } from "@earendil-works/pi-tui";
import { qualifiedId } from "../_shared/model.ts";
import type { ModelChoice } from "../_shared/pi-child.ts";
import {
  phaseDisplay,
  resolveModelSpec,
  rexActivity,
  safeText,
  sanitizeControlChars,
  selectModel,
  type CommandContext,
} from "../_shared/stage-ui.ts";
import {
  buildFollowupMessage,
  isBlocking,
  parsePlanReviewArgs,
  PLAN_REVIEW_USAGE,
  readPlanBlob,
  resolvePlanTarget,
  runPlanReview,
  summarizeFindings,
} from "./runner.ts";

/** Test seams for the reviewer child process and the session directory root. */
export type PlanReviewExtensionOptions = {
  runsDir?: string;
  env?: NodeJS.ProcessEnv;
  executable?: string;
  prefix?: string[];
  profilePath?: string;
};

/**
 * Returns the current model and every model that wrote an assistant message on the active branch.
 * A `cost-router/*` session records the routed physical model on each assistant message, so this
 * list also covers the models that the router picked.
 */
export function planningModelIds(ctx: Pick<CommandContext, "model" | "sessionManager">): string[] {
  const ids = new Set<string>();
  if (ctx.model) ids.add(qualifiedId(ctx.model.provider, ctx.model.id));
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type === "message" && entry.message.role === "assistant") {
      ids.add(qualifiedId(entry.message.provider, entry.message.model));
    }
  }
  return [...ids];
}

export function registerPlanReview(pi: ExtensionAPI, options: PlanReviewExtensionOptions = {}): void {
  const entryType = "plan-review-progress";
  pi.registerEntryRenderer<string>(
    entryType,
    (entry, _options, theme) => new Text(`${theme.fg("accent", "Plan review")} — ${entry.data ?? ""}`, 1, 0),
  );

  const runsDir = options.runsDir ?? path.join(os.homedir(), ".pi", "agent", "plan-review", "runs");
  const env = options.env ?? process.env;
  let active: AbortController | undefined;
  let finished: Promise<void> | undefined;
  let shuttingDown = false;
  let terminal: Terminal | undefined;
  const activity = rexActivity((seq) => terminal?.write(seq), {
    id: "plan-review",
    app: "pi-plan-review",
    title: "Plan review",
  });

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

  pi.registerCommand("plan-review-cancel", {
    description: "Stop an active /plan-review run",
    handler: async (_, ctx) => {
      if (active) active.abort();
      else ctx.ui.notify("No active plan review", "info");
    },
  });

  pi.registerCommand("plan-review", {
    description:
      "Review a committed plan.md with an independent headless /systematic-review (/plan-review [<plan-path>] [--reviewer <provider/model>:<thinking>])",
    handler: async (arg, ctx) => {
      let args: ReturnType<typeof parsePlanReviewArgs>;
      try {
        args = parsePlanReviewArgs(arg);
      } catch (error) {
        ctx.ui.notify(safeText(error, 1024), "error");
        return;
      }
      if (active || env.PI_STAGE_RUNNER_CHILD === "1" || !ctx.hasUI || !ctx.isIdle()) {
        ctx.ui.notify(`${PLAN_REVIEW_USAGE} in an idle interactive parent session`, "error");
        return;
      }
      const excludedModelIds = planningModelIds(ctx);
      let reviewer: ModelChoice | undefined;
      try {
        if (args.reviewer) reviewer = resolveModelSpec(ctx, "reviewer", args.reviewer, excludedModelIds);
      } catch (error) {
        ctx.ui.notify(safeText(error, 1024), "error");
        return;
      }

      const controller = new AbortController();
      const { signal } = controller;
      active = controller;
      const display = phaseDisplay(
        (lines) => ctx.ui.setWidget(entryType, lines),
        (summary) => pi.appendEntry(entryType, summary),
        (message) => ctx.ui.notify(message, "info"),
      );

      let state: "clear" | "done" | "error" = "clear";
      let outcome = "Plan review canceled.";

      finished = (async () => {
        ctx.ui.setWidget(entryType, (tui) => {
          terminal = tui.terminal;
          return { render: () => [], invalidate() {} };
        });

        const target = await resolvePlanTarget({
          cwd: ctx.cwd,
          planPath: args.planPath,
          choose: (candidates) => ctx.ui.select("Select plan.md to review", candidates, { signal }),
          env,
          signal,
        });
        if (!target) return undefined;
        const model = reviewer ?? (await selectModel(ctx, signal, "plan reviewer", excludedModelIds));
        if (!model) return undefined;

        const { runId, handoff } = await runPlanReview({
          target,
          model,
          excludedModelIds,
          runsDir,
          signal,
          env,
          executable: options.executable,
          prefix: options.prefix,
          profilePath: options.profilePath,
          onEvent: (event) => {
            if (event.type === "run-start") activity.setRunId(event.runId);
            else if (event.type === "phase" && event.phase !== "recovery") activity.phase(event.phase);
            display.onEvent(event);
          },
        });
        // Cancel or shutdown can arrive after the reviewer child exits; do not report or deliver then.
        signal.throwIfAborted();
        const counts = summarizeFindings(handoff.findings);
        if (!handoff.findings.some(isBlocking)) {
          ctx.ui.notify(
            `Plan review found ${counts}. Reviewer summary: ${safeText(handoff.summary)}\nNext: /stage-runner ${target.planPath}`,
            "info",
          );
          return `Plan review clean: ${counts} (${runId})`;
        }
        // The planning session can commit plan edits while the reviewer runs.
        const currentBlob = await readPlanBlob(target.root, target.planRel, env);
        signal.throwIfAborted();
        if (currentBlob !== handoff.reviewedBlob) {
          ctx.ui.notify(
            `Plan review is stale: ${target.planRel} changed at HEAD after blob ${handoff.reviewedBlob}. Findings were not sent. Rerun /plan-review ${target.planPath}`,
            "warning",
          );
          return `Plan review stale: ${counts} (${runId})`;
        }
        pi.sendMessage(
          {
            customType: "plan-review-findings",
            content: buildFollowupMessage(target.planPath, handoff),
            display: true,
            details: { runId, planPath: target.planPath, reviewedBlob: handoff.reviewedBlob },
          },
          { triggerTurn: true, deliverAs: "followUp" },
        );
        return `Plan review sent findings: ${counts} (${runId})`;
      })()
        .then((result) => {
          if (result === undefined) return;
          state = "done";
          outcome = result;
        })
        .catch((error) => {
          state = signal.aborted ? "clear" : "error";
          outcome = state === "clear" ? "Plan review canceled." : "Plan review stopped. See error notification.";
          if (shuttingDown) return;
          ctx.ui.notify(safeText(error, 4096), "error");
        })
        .finally(() => {
          active = undefined;
          activity.end(state, outcome);
          display.finish(sanitizeControlChars(outcome));
        });
    },
  });
}

export default function planReview(pi: ExtensionAPI): void {
  registerPlanReview(pi);
}
