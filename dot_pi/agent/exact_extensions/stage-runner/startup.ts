import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";
import type { GitClient } from "../_shared/git.ts";
import { modelId, runChild, stageChildExtensions, type ModelChoice } from "../_shared/pi-child.ts";
import type { PublicationTarget, Publisher } from "../_shared/publish.ts";
import { safeText } from "../_shared/stage-ui.ts";
import type { StageStore } from "./store.ts";

export type StartupRebaseParams = {
  runId: string;
  cwd: string;
  sessionRoot: string;
  branch: string;
  planRel: string;
  planBlob: string;
  originalHead: string;
  pinnedBase: string;
  remoteHead: string;
  verifierModel: ModelChoice;
  target: PublicationTarget;
  publisher: Publisher;
  git: GitClient;
  store: StageStore;
  env?: NodeJS.ProcessEnv;
  profilePath?: string;
  executable?: string;
  prefix?: string[];
  idleMs?: number;
  wallMs?: number;
  signal: AbortSignal;
  onMessage: (text: string) => void;
  onUncertain: (detail: string) => void;
  spawnRebase?: (bin: string, args: string[], options: SpawnOptions) => ChildProcess;
  rebaseTermGraceMs?: number;
};

export async function runStartupRebase(params: StartupRebaseParams): Promise<string> {
  const {
    runId,
    cwd,
    sessionRoot,
    branch,
    planRel,
    planBlob,
    originalHead,
    pinnedBase,
    remoteHead,
    verifierModel,
    target,
    publisher,
    git,
    store,
    signal,
    onMessage,
    onUncertain,
    spawnRebase = spawn,
    rebaseTermGraceMs = 3_000,
  } = params;

  const featureRef = `refs/heads/${branch}`;
  const context = `original ${originalHead}, pinned ${pinnedBase}`;

  for (const op of ["rebase-merge", "rebase-apply", "MERGE_HEAD", "CHERRY_PICK_HEAD", "BISECT_START", "sequencer"]) {
    const opPath = path.resolve(cwd, await git.run(["rev-parse", "--git-path", op]));
    if (fs.existsSync(opPath)) {
      throw new Error(`Startup rebase stopped: ${op} exists; ${context}; no remote write`);
    }
  }

  const mergeBase = await git.mergeBase(originalHead, pinnedBase);
  const assertRestored = async () => {
    await git.assertCleanBranch(branch);
    if ((await git.head()) !== originalHead) throw new Error("Original HEAD not restored");
  };

  signal.throwIfAborted();
  const rebaseSignal = AbortSignal.any([signal, AbortSignal.timeout(120_000)]);
  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawnRebase(
        "git",
        [
          "-c", "core.hooksPath=/dev/null",
          "-c", "rebase.rebaseMerges=false",
          "rebase", "--no-autostash", "--no-autosquash", "--no-update-refs",
          pinnedBase,
        ],
        { cwd, env: params.env, stdio: "ignore", detached: true },
      );
      let failure: Error | undefined;
      let escalation: ReturnType<typeof setTimeout> | undefined;
      const abort = () => {
        const pid = child.pid;
        if (!pid) return;
        const killGroup = (sig: NodeJS.Signals) => {
          try {
            process.kill(-pid, sig);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== "ESRCH") failure = new Error("Could not stop Git rebase");
          }
        };
        killGroup("SIGTERM");
        escalation = setTimeout(() => killGroup("SIGKILL"), rebaseTermGraceMs);
      };
      child.once("error", (err) => {
        failure = err;
      });
      child.once("close", (code) => {
        clearTimeout(escalation);
        rebaseSignal.removeEventListener("abort", abort);
        if (failure || code !== 0) {
          reject(failure ?? new Error(rebaseSignal.aborted ? "Rebase canceled or timed out" : `Git rebase exited with ${code}`));
        } else {
          resolve();
        }
      });
      rebaseSignal.addEventListener("abort", abort, { once: true });
      if (rebaseSignal.aborted) abort();
    });
  } catch (error) {
    try {
      await git.run(["-c", "core.hooksPath=/dev/null", "rebase", "--abort"]);
      await assertRestored();
    } catch (restoreError) {
      const detail = `Startup rebase abort failed: ${safeText(error)}; ${safeText(restoreError)}`;
      store.appendEvent(runId, "startup_uncertain", { step: "rebase-abort", detail, originalHead, pinnedBase });
      onUncertain(detail);
      throw new Error(`${detail}; keep lock and inspect Git state`);
    }
    throw new Error(`Startup rebase stopped: ${safeText(error)}; ${context}; restored ${originalHead}; no remote write`);
  }

  let rebased: string | undefined;
  let step = "check";
  let remoteEffect = "no remote write";

  try {
    rebased = await git.head();
    await git.assertCleanBranch(branch);
    signal.throwIfAborted();
    if (!(await git.isAncestor(pinnedBase, rebased)) || (await git.revParse(`${rebased}:${planRel}`)) !== planBlob) {
      throw new Error("Rebased HEAD does not contain the pinned base and exact reviewed plan blob");
    }
    onMessage(`Rebased ${originalHead} to ${rebased} onto ${pinnedBase}`);

    const attemptId = store.startAttempt({
      runId,
      stage: "startup-check",
      seq: 1,
      modelId: modelId(verifierModel),
      headBefore: rebased,
    });

    const prompt =
      `Startup check: Review whether the committed plan at ${JSON.stringify(planRel)} still fits.\n` +
      `Original HEAD: ${originalHead}. Pinned base: ${pinnedBase}. Rebased HEAD: ${rebased}. Reviewed plan blob: ${planBlob}.\n` +
      `Inspect upstream changes in ${mergeBase}..${pinnedBase} that touch plan-referenced paths. Check binding assumptions, referenced files and symbols, and validation commands. Do not edit, commit, or push.\n` +
      `Submit the handoff with submit_stage_handoff (head ${rebased}, planBlob ${planBlob}, status "fits" or "blocked" with reason).`;

    const childRes = await runChild({
      cwd,
      model: verifierModel,
      prompt,
      handoffStage: "startup-check",
      sessionDir: path.join(sessionRoot, "startup-check", "sessions"),
      extensions: stageChildExtensions(params.env ?? process.env, "startup-check", params.profilePath),
      excludeTools: ["write", "edit"],
      env: params.env,
      executable: params.executable,
      prefix: params.prefix,
      idleMs: params.idleMs,
      wallMs: params.wallMs,
      signal,
    });

    await git.assertCleanBranch(branch);
    if ((await git.head()) !== rebased) throw new Error("Startup checker changed HEAD");
    const verdict = childRes.handoff;
    if (!verdict) throw new Error("Startup checker did not call submit_stage_handoff");
    if (verdict.head !== rebased || verdict.planBlob !== planBlob) {
      throw new Error("Startup verdict does not match the rebased snapshot");
    }
    if (verdict.status === "blocked") {
      store.finishAttempt(attemptId, {
        status: "blocked",
        headAfter: rebased,
        sessionId: childRes.sessionId,
        sessionFile: childRes.sessionFile,
        handoff: verdict,
        stderrTail: childRes.stderrTail,
        error: verdict.reason,
        turns: childRes.turns,
        elapsedMs: childRes.elapsedMs,
      });
      throw new Error(`Startup check blocked: ${safeText(verdict.reason)}`);
    }

    store.finishAttempt(attemptId, {
      status: "accepted",
      headAfter: rebased,
      sessionId: childRes.sessionId,
      sessionFile: childRes.sessionFile,
      handoff: verdict,
      stderrTail: childRes.stderrTail,
      turns: childRes.turns,
      elapsedMs: childRes.elapsedMs,
    });
    store.appendEvent(runId, "startup_check_fits", { base: rebased });
    onMessage("Startup check: fits");

    if (remoteHead !== "absent" && !(await git.isAncestor(remoteHead, rebased))) {
      step = "push";
      const pushed = await publisher.pushStartup(target, remoteHead, rebased, async () => {
        await git.assertCleanBranch(branch);
        if ((await git.head()) !== rebased) throw new Error("Rebased snapshot changed before push");
      });
      if (pushed.state === "rejected") throw new Error(`Lease rejected; observed ${pushed.observed}`);
      remoteEffect =
        pushed.state === "unknown"
          ? `remote outcome unknown; observed ${pushed.observed}`
          : `remote changed to ${pushed.observed}`;
      if (pushed.state === "unknown" || pushed.state === "changed") {
        const detail = pushed.state === "changed" ? pushed.reason : "Push result not confirmed";
        store.appendEvent(runId, "startup_uncertain", { step, rebased, remoteHead, remoteEffect, detail });
        onUncertain(detail);
        throw new Error(detail);
      }
      onMessage(`Pushed ${rebased} to ${branch} with lease on ${remoteHead}`);
      if (signal.aborted) {
        onUncertain("Canceled after startup push");
        throw new Error("Canceled after the push");
      }
    }

    return rebased;
  } catch (error) {
    if (remoteEffect !== "no remote write") {
      store.appendEvent(runId, "startup_stop", { step, originalHead, pinnedBase, rebased, remoteHead, remoteEffect, error: safeText(error) });
      throw new Error(
        `Startup ${step} stopped: ${safeText(error)}; ${context}, captured ${remoteHead}, rebased ${rebased}; ${remoteEffect}`,
      );
    }
    try {
      const currentRef = await git.run(["rev-parse", "--symbolic-full-name", "HEAD"]);
      if (currentRef !== featureRef) {
        throw new Error(`Expected ${featureRef}, found ${currentRef}; no reset attempted`);
      }
      await git.run(["-c", "core.hooksPath=/dev/null", "reset", "--keep", originalHead]);
      await assertRestored();
    } catch (restoreError) {
      const detail = `Startup ${step} restore failed: ${safeText(error)}; ${safeText(restoreError)}`;
      store.appendEvent(runId, "startup_uncertain", { step, detail, originalHead, pinnedBase, rebased });
      onUncertain(detail);
      throw new Error(`${detail}; keep lock and inspect Git state`);
    }
    store.appendEvent(runId, "startup_stop", { step, originalHead, pinnedBase, rebased, remoteHead, restored: originalHead, error: safeText(error) });
    onMessage(`Restored ${originalHead} after startup ${step} stopped`);
    throw new Error(
      `Startup ${step} stopped: ${safeText(error)}; ${context}, restored ${originalHead}; no remote write`,
    );
  }
}
