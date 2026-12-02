import * as fs from "node:fs";
import path from "node:path";
import { evidence, evidenceStat, objectId, runIdPattern } from "./_lock.ts";
import { writeAtomicJson } from "../_shared/fs.ts";
import { isRexId } from "../_shared/rex.ts";

const stages = ["execute", "simplify", "verify"] as const;
const statuses = ["running", "completed", "stopped", "uncertain"] as const;
const phases = ["init", "startup", ...stages, "recovery", "publish", "review", "fix"] as const;
export type ResumableStage = (typeof stages)[number];
export type StateStatus = (typeof statuses)[number];
export type RecoveryState = {
  stage: ResumableStage;
  blockId?: string;
  failureFile: string;
  attemptDir: string;
  working?: boolean;
};
export type RunState = {
  schemaVersion: 1;
  runId: string;
  status: StateStatus;
  phase: (typeof phases)[number];
  nextStage: ResumableStage | null;
  acceptedAttempt: string | null;
  plan: string;
  cwd: string;
  branch: string;
  base: string;
  blob: string;
  originalHead: string;
  pinnedBase?: string;
  currentHead: string;
  writers: string[];
  simplifiedBy?: string;
  verifies: number;
  published?: { url: string; number: number; head: string };
  reviewedHeads: number;
  resumedFrom?: string;
  updatedAt: string;
  outcome?: string;
  recovery?: RecoveryState;
};

export type RunEvent =
  | { type: "run-start"; plan: string; branch: string; resumedFrom?: string }
  | { type: "phase"; phase: RunState["phase"]; launch?: number; slice?: { number: number; title: string } }
  | ({ type: "recovery-opened"; blockId: string } & Omit<RecoveryState, "working">)
  | { type: "recovery-status"; stage: ResumableStage; working: boolean }
  | { type: "stage-accepted"; stage: ResumableStage; attempt: number; head: string; recovered: boolean }
  | ({ type: "published" } & NonNullable<RunState["published"]>)
  | { type: "resume-checkpoint"; resumeRunId: string }
  | { type: "run-end"; status: Exclude<StateStatus, "running">; outcome: string; resume: string | null };
export type RunEventRecord = RunEvent & { schemaVersion: 1; ts: string; runId: string };

const matches = (value: unknown, pattern: RegExp) => typeof value === "string" && pattern.test(value);
const absolutePath = (value: unknown): value is string =>
  typeof value === "string" && path.isAbsolute(value) && !/[\r\n\0]/.test(value);
const count = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const modelId = (value: unknown) => matches(value, /^[^/\s\x00-\x1f]+\/[^\s\x00-\x1f]+$/);

export function writeRunState(dir: string, state: RunState): void {
  writeAtomicJson(path.join(dir, "state.json"), state, { mode: 0o600, trailingNewline: true });
}

export function appendRunEvent(dir: string, record: RunEventRecord): void {
  const line = Buffer.from(JSON.stringify(record) + "\n");
  // deliberate: Each line is capped at 16 KiB. Human turns bound record volume, and prune() removes old completed runs. Add per-run rotation if automated status updates increase volume.
  if (line.length > 16 * 1024) throw Error("Run event exceeds 16 KiB");
  const { O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  // A FIFO must not block open before the descriptor check rejects it.
  const fd = fs.openSync(path.join(dir, "events.jsonl"), O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_NONBLOCK, 0o600);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid?.() || stat.mode & 0o077)
      throw Error("Run event log must be a private regular file");
    if (fs.writeSync(fd, line) !== line.length) throw Error("Short write to run event log");
  } finally {
    fs.closeSync(fd);
  }
}

function verdictPath(root: string, head: string): string {
  if (!objectId(head)) throw Error("Invalid verify verdict head");
  return path.join(root, "verdict-" + head);
}

export function writeVerdictMarker(root: string, head: string): void {
  // deliberate: prune() retains these small files. If their count matters, prune markers with no retained run.
  writeAtomicJson(verdictPath(root, head), { head }, { mode: 0o600, trailingNewline: true });
}

export function hasVerdictMarker(root: string, head: string): boolean {
  return evidenceStat(verdictPath(root, head)) !== undefined;
}

export function readRunState(dir: string): RunState | undefined {
  let data: Record<string, unknown>;
  try { data = evidence(path.join(dir, "state.json")); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw Error("Cannot read private state.json evidence", { cause: error });
  }
  const { status, phase, nextStage, acceptedAttempt, plan, writers, simplifiedBy, published, updatedAt, recovery } = data;
  if (data.schemaVersion !== 1 || !matches(data.runId, runIdPattern) ||
      !statuses.some(value => value === status) || !phases.some(value => value === phase) ||
      (nextStage !== null && !stages.some(value => value === nextStage)) ||
      ((status === "completed" || status === "uncertain") && nextStage !== null) ||
      (acceptedAttempt !== null && !matches(acceptedAttempt, /^(?:execute|simplify)-[1-9]\d{0,5}$/)) ||
      !absolutePath(plan) || !/\/plans\/[^/]+\/plan\.md$/.test(plan) || !absolutePath(data.cwd) ||
      typeof data.branch !== "string" || !data.branch || /[\s\x00-\x1f]/.test(data.branch) ||
      ![data.base, data.blob, data.originalHead, data.currentHead].every(objectId) ||
      (data.pinnedBase !== undefined && !objectId(data.pinnedBase)) ||
      !Array.isArray(writers) || writers.length > 128 || !writers.every(modelId) ||
      ((simplifiedBy !== undefined || nextStage === "verify") && !modelId(simplifiedBy)) ||
      !count(data.verifies) || !count(data.reviewedHeads) ||
      (published !== undefined && !publicationRecord(published)) ||
      (recovery !== undefined && !recoveryRecord(recovery)) ||
      (data.resumedFrom !== undefined && !matches(data.resumedFrom, runIdPattern)) ||
      typeof updatedAt !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(updatedAt) ||
      !Number.isFinite(Date.parse(updatedAt)) || (data.outcome !== undefined && typeof data.outcome !== "string"))
    throw Error("Invalid state.json schema");
  return data as RunState;
}

function recoveryRecord(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { stage, blockId, failureFile, attemptDir, working } = value as Record<string, unknown>;
  return stages.some(value => value === stage) && (blockId === undefined || isRexId("block", blockId)) &&
    absolutePath(failureFile) && absolutePath(attemptDir) && (working === undefined || typeof working === "boolean");
}

function publicationRecord(value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const { url, number, head } = value as Record<string, unknown>;
  return typeof url === "string" && url.length > 0 && count(number) && number > 0 && objectId(head);
}
