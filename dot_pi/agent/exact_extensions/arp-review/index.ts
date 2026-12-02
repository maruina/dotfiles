import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text, type Terminal } from "@earendil-works/pi-tui";
import {
  phaseDisplay,
  rexActivity,
  safeText,
  sanitizeControlChars,
  selectModel,
  trackPublishedPr,
} from "../_shared/stage-ui.ts";
import { defaultStatePaths } from "../stage-runner/index.ts";
import { parseArpReviewArgs, runArpReview } from "./runner.ts";

function deadlineMs(name: string, fallback: number): number {
  const ms = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(ms) || ms <= 0 || ms > 2_147_483_647) {
    throw new Error(`Invalid milliseconds in ${name}`);
  }
  return ms;
}

export default function arpReviewExtension(pi: ExtensionAPI): void {
  const entryType = "arp-review-progress";
  pi.registerEntryRenderer<string>(
    entryType,
    (entry, _options, theme) => new Text(`${theme.fg("accent", "ARP review")} — ${entry.data ?? ""}`, 1, 0),
  );

  const { dbPath, runsDir } = defaultStatePaths();
  let active: AbortController | undefined;
  let finished: Promise<void> | undefined;
  let shuttingDown = false;
  let terminal: Terminal | undefined;
  const activity = rexActivity((seq) => terminal?.write(seq), {
    id: "arp-review",
    app: "pi-arp-review",
    title: "ARP review",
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

  pi.registerCommand("arp-review-cancel", {
    description: "Stop an active /arp-review run",
    handler: async (_, ctx) => {
      if (active) active.abort();
      else ctx.ui.notify("No active ARP review", "info");
    },
  });

  pi.registerCommand("arp-review", {
    description: "Run Agentic Review for an existing PR in the work profile (/arp-review [<pr-url>] [--max-heads <N>])",
    handler: async (arg, ctx) => {
      let args: ReturnType<typeof parseArpReviewArgs>;
      try {
        args = parseArpReviewArgs(arg);
      } catch (error) {
        ctx.ui.notify(safeText(error, 1024), "error");
        return;
      }
      if (active || process.env.PI_STAGE_RUNNER_CHILD === "1" || !ctx.hasUI) {
        ctx.ui.notify("Use /arp-review [<pr-url>] [--max-heads <N>] in an idle interactive parent session", "error");
        return;
      }

      const controller = new AbortController();
      active = controller;
      const display = phaseDisplay(
        (lines) => ctx.ui.setWidget(entryType, lines),
        (summary) => pi.appendEntry(entryType, summary),
        (message) => ctx.ui.notify(message, "info"),
      );

      let state: "clear" | "done" | "error" = "clear";
      let declined = false;
      let outcome = "ARP review canceled.";

      finished = (async () => {
        if (args.prUrl) pi.events?.emit("pr-status:track", { url: args.prUrl });
        ctx.ui.setWidget(entryType, (tui) => {
          terminal = tui.terminal;
          return { render: () => [], invalidate() {} };
        });

        const model = await selectModel(ctx, controller.signal, "ARP fix");
        if (!model) return undefined;

        const runId = await runArpReview({
          cwd: ctx.cwd,
          dbPath,
          runsDir,
          model,
          maxHeads: args.maxHeads,
          prUrl: args.prUrl,
          signal: controller.signal,
          idleMs: deadlineMs("PI_STAGE_RUNNER_IDLE_MS", 600_000),
          wallMs: deadlineMs("PI_STAGE_RUNNER_WALL_MS", 3_600_000),
          onEvent: (event) => {
            trackPublishedPr(pi, event);
            if (event.type === "run-start") activity.setRunId(event.runId);
            else if (event.type === "phase" && event.phase !== "recovery") activity.phase(event.phase);
            display.onEvent(event);
          },
          confirm: async (target, signal) => {
            activity.permission("confirm ARP review");
            const accepted = await ctx.ui.confirm("Start ARP review?", target, { signal });
            declined = !accepted;
            return accepted;
          },
        });
        return `ARP complete - No issues found (${runId})`;
      })()
        .then((result) => {
          if (result === undefined) return;
          state = "done";
          outcome = result;
        })
        .catch((error) => {
          state = controller.signal.aborted || declined ? "clear" : "error";
          outcome = state === "clear" ? "ARP review canceled." : "ARP review stopped. See error notification.";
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
