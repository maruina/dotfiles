import os from "node:os";
import path from "node:path";
import { stripVTControlCharacters } from "node:util";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text, type Terminal } from "@earendil-works/pi-tui";
import { createGit } from "../_shared/git.ts";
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
  formatCommandPath,
  isBlocking,
  isPlanUnmodified,
  parsePlanReviewArgs,
  PLAN_REVIEW_USAGE,
  planDeliveryStaleReason,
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

/** Resolves when the planning session is idle; rejects when `signal` aborts first. */
async function waitUntilIdle(ctx: CommandContext, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      ctx.waitForIdle(),
      new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason);
        signal.addEventListener("abort", onAbort, { once: true });
      }),
    ]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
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
      let completionDetails = "";
      const display = phaseDisplay(
        (lines) => ctx.ui.setWidget(entryType, lines),
        (summary) => pi.appendEntry(entryType, summary + completionDetails),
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

        const { runId, handoff, reviewerModelIds } = await runPlanReview({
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
        // The planning session can use more models while the reviewer runs, so recheck independence
        // against the current session immediately before each report or delivery.
        const assertIndependent = () => {
          const planning = planningModelIds(ctx);
          const overlap = reviewerModelIds.filter((id) => planning.includes(id));
          if (overlap.length) {
            throw new Error(
              `Plan review result discarded: the planning session also used reviewer model ${overlap.join(", ")}. Rerun /plan-review ${formatCommandPath(target.planPath)} with another --reviewer`,
            );
          }
        };
        const counts = summarizeFindings(handoff.findings);
        const blocking = handoff.findings.some(isBlocking);
        // The active turn can edit or commit plan.md before a queued follow-up runs or the user acts on
        // the clean /stage-runner handoff. So check freshness before either result is delivered.
        // Wait until Pi is idle. If a turn starts during the async reads, wait and check again.
        const git = createGit(target.root, env);
        let reason: string | undefined;
        for (;;) {
          await waitUntilIdle(ctx, signal);
          const sampledHead = await git.run(["rev-parse", "HEAD"], { signal });
          const [currentBlob, planUnmodified] = await Promise.all([
            readPlanBlob(target.root, target.planRel, env),
            isPlanUnmodified(target.root, target.planRel, env),
          ]);
          signal.throwIfAborted();
          if (!ctx.isIdle()) continue;
          assertIndependent();
          if (currentBlob !== handoff.reviewedBlob) reason = "changed at HEAD";
          else if (!planUnmodified) reason = "has uncommitted changes";
          else reason = planDeliveryStaleReason(target, sampledHead, env);
          break;
        }
        if (reason) {
          ctx.ui.notify(
            `Plan review is stale: ${target.planRel} ${reason} after blob ${handoff.reviewedBlob}. ${blocking ? "Findings were not sent" : "The clean result does not apply"}. Rerun /plan-review ${formatCommandPath(target.planPath)}`,
            "warning",
          );
          return `Plan review stale: ${counts} (${runId})`;
        }
        if (!blocking) {
          const summary = stripVTControlCharacters(handoff.summary)
            .split(/\r\n?|\n/u)
            .map((line) => sanitizeControlChars(line))
            .join("\n")
            .trim();
          const chars = Array.from(summary);
          const preview = chars.length > 500 ? `${chars.slice(0, 499).join("").trimEnd()}…` : summary;
          completionDetails = `\n\nReviewer summary:\n${preview}\n\nNext:\n/stage-runner ${formatCommandPath(target.planPath)}`;
          return `No blocking findings: ${counts} (${runId})`;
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
