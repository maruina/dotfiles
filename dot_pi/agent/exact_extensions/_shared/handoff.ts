import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type, type TSchema } from "typebox";
import { isFullSha, isObjectId } from "./git.ts";

export type HandoffStage =
  | "execute"
  | "simplify"
  | "verify"
  | "startup-check"
  | "pr-draft"
  | "arp-fix";

export type WriterBlocker = {
  step: string;
  reason: string;
  evidence: string;
  nextAction: string;
};

export type WriterHandoff<S extends "execute" | "simplify" = "execute" | "simplify"> =
  | { schemaVersion: 1; stage: S; summary: string; status: "success" }
  | { schemaVersion: 1; stage: S; summary: string; status: "blocked"; blocker: WriterBlocker };

export type ExecuteHandoff = WriterHandoff<"execute">;
export type SimplifyHandoff = WriterHandoff<"simplify">;

export type VerifyHandoff = {
  schemaVersion: 1;
  stage: "verify";
  summary: string;
  status: "VERIFIED" | "BLOCKED";
  findings?: Record<string, unknown>[];
};

export type StartupCheckHandoff =
  | { schemaVersion: 1; stage: "startup-check"; summary: string; head: string; planBlob: string; status: "fits" }
  | { schemaVersion: 1; stage: "startup-check"; summary: string; head: string; planBlob: string; status: "blocked"; reason: string };

export type PrDraftHandoff =
  | { schemaVersion: 1; stage: "pr-draft"; summary: string; title: string; body: string }
  | { schemaVersion: 1; stage: "pr-draft"; summary: string; blocked: string };

export type ArpFixEntry =
  | { id: number; disposition: "needs-operator"; reason: string }
  | { id: number; disposition: "fixed"; fixSha: string; changeSummary: string };

export type ArpFixHandoff = {
  schemaVersion: 1;
  stage: "arp-fix";
  summary: string;
  findings: ArpFixEntry[];
};

export type HandoffPayload =
  | ExecuteHandoff
  | SimplifyHandoff
  | VerifyHandoff
  | StartupCheckHandoff
  | PrDraftHandoff
  | ArpFixHandoff;

export type HandoffPayloadFor<S extends HandoffStage> = Extract<HandoffPayload, { stage: S }>;

const nonblank = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const positiveInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

export function validateArpFixFindings(value: unknown): ArpFixEntry[] {
  if (!Array.isArray(value)) throw new Error("Invalid arp-fix findings");
  const seen = new Set<number>();
  for (const entry of value) {
    if (!isRecord(entry) || !positiveInt(entry.id)) {
      throw new Error("Invalid arp-fix findings");
    }
    if (entry.disposition === "needs-operator") {
      if (!nonblank(entry.reason)) throw new Error("Invalid arp-fix findings");
    } else if (entry.disposition === "fixed") {
      if (!isFullSha(entry.fixSha) || !nonblank(entry.changeSummary) || entry.changeSummary.length > 1024) {
        throw new Error("Invalid arp-fix findings");
      }
    } else {
      throw new Error("Invalid arp-fix findings");
    }
    if (seen.has(entry.id)) throw new Error(`Duplicate finding ${entry.id} in fix handoff`);
    seen.add(entry.id);
  }
  return value as ArpFixEntry[];
}

export function validateHandoffPayload<S extends HandoffStage>(raw: unknown, stage: S): HandoffPayloadFor<S> {
  if (!isRecord(raw) || raw.schemaVersion !== 1 || raw.stage !== stage || !nonblank(raw.summary)) {
    throw new Error("Invalid handoff header");
  }
  const encoded = JSON.stringify(raw);
  if (Buffer.byteLength(encoded, "utf8") > 65_536) {
    throw new Error("Oversized handoff: must be <= 64 KiB");
  }
  switch (stage) {
    case "execute":
    case "simplify": {
      if (raw.status === "success") return raw as HandoffPayloadFor<S>;
      const blocker = isRecord(raw.blocker) ? raw.blocker : undefined;
      if (
        raw.status === "blocked" &&
        blocker &&
        (["step", "reason", "evidence", "nextAction"] as const).every((k) => nonblank(blocker[k]))
      ) {
        return raw as HandoffPayloadFor<S>;
      }
      throw new Error("Invalid writer status or blocker");
    }
    case "verify": {
      if (
        (raw.status !== "VERIFIED" && raw.status !== "BLOCKED") ||
        (raw.findings !== undefined && (!Array.isArray(raw.findings) || !raw.findings.every(isRecord)))
      ) {
        throw new Error("Invalid verify verdict");
      }
      return raw as HandoffPayloadFor<S>;
    }
    case "startup-check": {
      if (
        !isObjectId(raw.head) ||
        !isObjectId(raw.planBlob) ||
        !(raw.status === "fits" || (raw.status === "blocked" && nonblank(raw.reason)))
      ) {
        throw new Error("Invalid startup-check verdict");
      }
      return raw as HandoffPayloadFor<S>;
    }
    case "pr-draft": {
      if (typeof raw.blocked === "string") {
        if (
          !nonblank(raw.blocked) ||
          raw.blocked.includes("\0") ||
          Buffer.byteLength(raw.blocked.replace(/[\r\n]+/g, " ").trim(), "utf8") > 512 ||
          raw.title !== undefined ||
          raw.body !== undefined
        ) {
          throw new Error("Invalid pr-draft blocked payload");
        }
        return raw as HandoffPayloadFor<S>;
      }
      if (
        !nonblank(raw.title) ||
        !nonblank(raw.body) ||
        /[\r\n\0]/.test(raw.title) ||
        raw.body.includes("\0") ||
        Buffer.byteLength(raw.title, "utf8") > 256 ||
        Buffer.byteLength(raw.body, "utf8") > 32_768
      ) {
        throw new Error("Invalid pr-draft title or body");
      }
      return raw as HandoffPayloadFor<S>;
    }
    case "arp-fix": {
      validateArpFixFindings(raw.findings);
      return raw as HandoffPayloadFor<S>;
    }
  }
}

const summaryField = Type.String({ description: "Nonblank summary of the stage result." });

const writerSchema = Type.Object({
  summary: summaryField,
  status: Type.Union([Type.Literal("success"), Type.Literal("blocked")], {
    description: 'Stage status: "success" or "blocked".',
  }),
  blocker: Type.Optional(
    Type.Object({
      step: Type.String(),
      reason: Type.String(),
      evidence: Type.String(),
      nextAction: Type.String(),
    }),
  ),
});

const parametersByStage: Record<HandoffStage, TSchema> = {
  execute: writerSchema,
  simplify: writerSchema,
  verify: Type.Object({
    summary: summaryField,
    status: Type.Union([Type.Literal("VERIFIED"), Type.Literal("BLOCKED")], {
      description: 'Independent verification verdict: "VERIFIED" or "BLOCKED".',
    }),
    findings: Type.Array(Type.Record(Type.String(), Type.Unknown()), {
      description: "Flat list of finding objects (empty array [] when none).",
    }),
  }),
  "startup-check": Type.Object({
    summary: summaryField,
    status: Type.Union([Type.Literal("fits"), Type.Literal("blocked")]),
    head: Type.String({ description: "Rebased HEAD commit SHA." }),
    planBlob: Type.String({ description: "Reviewed plan Git blob SHA." }),
    reason: Type.Optional(Type.String({ description: 'Required when status is "blocked".' })),
  }),
  "pr-draft": Type.Object({
    summary: summaryField,
    title: Type.Optional(Type.String({ description: "Single-line PR title (<= 256 UTF-8 bytes)." })),
    body: Type.Optional(Type.String({ description: "Markdown PR body (<= 32768 UTF-8 bytes)." })),
    blocked: Type.Optional(Type.String({ description: "One-line blocker reason (omit title/body when set)." })),
  }),
  "arp-fix": Type.Object({
    summary: summaryField,
    findings: Type.Array(
      Type.Union([
        Type.Object({
          id: Type.Integer(),
          disposition: Type.Literal("fixed"),
          fixSha: Type.String(),
          changeSummary: Type.String(),
        }),
        Type.Object({
          id: Type.Integer(),
          disposition: Type.Literal("needs-operator"),
          reason: Type.String(),
        }),
      ]),
    ),
  }),
};

export function isHandoffStage(value: string | undefined): value is HandoffStage {
  return value !== undefined && Object.hasOwn(parametersByStage, value);
}

export default function stageRunnerHandoff(pi: ExtensionAPI): void {
  const stage = process.env.PI_STAGE_RUNNER_STAGE;
  if (!isHandoffStage(stage)) return;

  pi.registerTool({
    name: "submit_stage_handoff",
    label: "Submit stage handoff",
    description: "Validate and submit the structured result for this stage to the stage runner.",
    parameters: parametersByStage[stage] as never,
    async execute(_toolCallId, params) {
      const payload = validateHandoffPayload(
        {
          schemaVersion: 1,
          stage,
          ...(params as Record<string, unknown>),
        },
        stage,
      );
      return {
        content: [{ type: "text" as const, text: `Submitted validated ${stage} handoff.` }],
        details: { stage, payload },
      };
    },
  });
}
