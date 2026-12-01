import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type, type TObject } from "typebox";
import { writeAtomicJson } from "../_shared/fs.ts";

export type HandoffStage =
  | "execute"
  | "simplify"
  | "verify"
  | "startup-check"
  | "arp-fix"
  | "pr-draft"
  | "design-draft"
  | "design-review"
  | "design-plan";

const VALID_STAGES = new Set<string>([
  "execute",
  "simplify",
  "verify",
  "startup-check",
  "arp-fix",
  "pr-draft",
  "design-draft",
  "design-review",
  "design-plan",
]);

const nonblank = (s: unknown): s is string => typeof s === "string" && s.trim().length > 0;
const oid = (v: unknown): v is string => typeof v === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v);
const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const positiveInt = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v > 0;

type ArpFixFinding =
  | { id: number; disposition: "needs-operator"; reason: string }
  | { id: number; disposition: "fixed"; fixSha: string; changeSummary: string };

export function validateArpFixFindings(value: unknown): ArpFixFinding[] {
  if (!Array.isArray(value)) throw Error("Invalid arp-fix findings");
  const seen = new Set<number>();
  for (const entry of value) {
    if (!isRecord(entry) || !positiveInt(entry.id) || !(
      entry.disposition === "needs-operator" ? nonblank(entry.reason) :
        entry.disposition === "fixed" && typeof entry.fixSha === "string" &&
        /^[0-9a-f]{40}$/.test(entry.fixSha) && nonblank(entry.changeSummary) && entry.changeSummary.length <= 1024
    )) throw Error("Invalid arp-fix findings");
    if (seen.has(entry.id)) throw Error(`Duplicate finding ${entry.id} in fix handoff`);
    seen.add(entry.id);
  }
  return value;
}

export function validateHandoffPayload(raw: unknown, stage: HandoffStage): Record<string, unknown> {
  if (!isRecord(raw) || raw.schemaVersion !== 1 || raw.stage !== stage || !nonblank(raw.summary)) {
    throw Error("Invalid handoff header");
  }
  if (stage === "design-draft" || stage === "design-plan") {
    const draft = stage === "design-draft";
    if (!nonblank(raw[draft ? "designPath" : "planPath"]) || !oid(raw[draft ? "draftCommit" : "planCommit"])) {
      throw Error("Invalid managed artifact");
    }
    return raw;
  }
  if (stage === "design-review") {
    if (
      !oid(raw.reviewedBlob) ||
      !(raw.status === "clean" || (raw.status === "needs-human" && Array.isArray(raw.questions) && raw.questions.length > 0 && raw.questions.every(nonblank)))
    ) {
      throw Error("Invalid design review");
    }
    return raw;
  }
  if (stage === "startup-check") {
    if (!oid(raw.head) || !oid(raw.planBlob) || !(raw.status === "fits" || (raw.status === "blocked" && nonblank(raw.reason)))) {
      throw Error("Invalid startup-check verdict");
    }
    return raw;
  }
  if (stage === "arp-fix") {
    validateArpFixFindings(raw.findings);
    return raw;
  }
  if (stage === "pr-draft") {
    if (typeof raw.blocked === "string") {
      if (
        !nonblank(raw.blocked) ||
        raw.blocked.includes("\0") ||
        Buffer.byteLength(raw.blocked.replace(/[\r\n]+/g, " ").trim(), "utf8") > 512 ||
        raw.title !== undefined ||
        raw.body !== undefined
      ) {
        throw Error("Invalid pr-draft blocked payload");
      }
      return raw;
    }
    if (
      !nonblank(raw.title) ||
      !nonblank(raw.body) ||
      /[\r\n\0]/.test(raw.title) ||
      raw.body.includes("\0") ||
      Buffer.byteLength(raw.title, "utf8") > 256 ||
      Buffer.byteLength(raw.body, "utf8") > 32768
    ) {
      throw Error("Invalid pr-draft title or body");
    }
    return raw;
  }
  if (stage === "verify") {
    if (
      typeof raw.status !== "string" ||
      !["BLOCKED", "VERIFIED"].includes(raw.status) ||
      (raw.findings !== undefined && (!Array.isArray(raw.findings) || !raw.findings.every(isRecord)))
    ) {
      throw Error("Invalid verdict");
    }
  } else {
    const blocker = isRecord(raw.blocker) ? raw.blocker : undefined;
    if (
      raw.status !== "success" &&
      !(raw.status === "blocked" && blocker && ["step", "reason", "evidence", "nextAction"].every((k) => nonblank(blocker[k])))
    ) {
      throw Error("Invalid writer status or blocker");
    }
  }
  return raw;
}

const summary = Type.String({ description: "Nonblank summary of the stage result." });
const status = Type.Optional(Type.String({ description: "Stage verdict or status." }));
const findings = Type.Optional(Type.Array(Type.Record(Type.String(), Type.Unknown())));
const blocker = Type.Optional(Type.Object({
  step: Type.String(),
  reason: Type.String(),
  evidence: Type.String(),
  nextAction: Type.String(),
}));
const writer = Type.Object({ summary, status, blocker });
const parametersByStage: Record<HandoffStage, TObject> = {
  execute: writer,
  simplify: writer,
  verify: Type.Object({ summary, status, findings }),
  "startup-check": Type.Object({
    summary, status, head: Type.Optional(Type.String()), planBlob: Type.Optional(Type.String()), reason: Type.Optional(Type.String()),
  }),
  "arp-fix": Type.Object({ summary, findings }),
  "pr-draft": Type.Object({
    summary, title: Type.Optional(Type.String()), body: Type.Optional(Type.String()), blocked: Type.Optional(Type.String()),
  }),
  "design-draft": Type.Object({ summary, designPath: Type.Optional(Type.String()), draftCommit: Type.Optional(Type.String()) }),
  "design-review": Type.Object({ summary, status, reviewedBlob: Type.Optional(Type.String()), questions: Type.Optional(Type.Array(Type.String())) }),
  "design-plan": Type.Object({ summary, planPath: Type.Optional(Type.String()), planCommit: Type.Optional(Type.String()) }),
};

export default function stageRunnerHandoff(pi: ExtensionAPI): void {
  const handoffPath = process.env.PI_STAGE_RUNNER_HANDOFF ?? process.env.PI_DESIGN_HANDOFF;
  const stage = process.env.PI_STAGE_RUNNER_STAGE ?? process.env.PI_DESIGN_STAGE;
  if (!handoffPath || !stage || !VALID_STAGES.has(stage)) return;
  const typedStage = stage as HandoffStage;

  pi.registerTool({
    name: "submit_stage_handoff",
    label: "Submit stage handoff",
    description:
      "Validate and atomically write this stage's private (0600) JSON handoff file. Prefer this tool over manually writing the handoff file so schema errors are caught immediately.",
    parameters: parametersByStage[typedStage],
    async execute(_toolCallId, params) {
      const payload: Record<string, unknown> = {
        schemaVersion: 1,
        stage: typedStage,
        ...params,
      };
      validateHandoffPayload(payload, typedStage);
      const encoded = JSON.stringify(payload);
      if (Buffer.byteLength(encoded, "utf8") > 65536) {
        throw Error("Oversized handoff: must be <= 64 KiB");
      }
      writeAtomicJson(handoffPath, payload, { mode: 0o600 });
      return {
        content: [{ type: "text" as const, text: `Wrote validated ${typedStage} handoff to ${handoffPath} (0600).` }],
        details: { path: handoffPath, stage: typedStage },
      };
    },
  });
}
