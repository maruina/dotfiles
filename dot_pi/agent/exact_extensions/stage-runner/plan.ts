import * as fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { PlanSlice, TaskProgress } from "../_shared/stage-ui.ts";

type PlanParserModule = {
  unfencedLines: (plan: string) => string[];
  unchecked: (plan: string) => string[];
  parseNextSlice: (plan: string) => { grouped: boolean; nextSlice: PlanSlice | null; remainingCount: number };
  extractPlanWriters: (plan: string) => string[];
};

const agentDir = path.resolve(import.meta.dirname, "../..");
const parserPath = ["exact_scripts", "scripts"]
  .map((dir) => path.join(agentDir, dir, "_plan-parser.mjs"))
  .find((file) => fs.existsSync(file));
if (!parserPath) throw new Error("Shared plan parser (_plan-parser.mjs) is missing");

const sharedParser = (await import(pathToFileURL(parserPath).href)) as PlanParserModule;

export const unfencedLines = (plan: string): string[] => sharedParser.unfencedLines(plan);
export const unchecked = (plan: string): string[] => sharedParser.unchecked(plan);
export const extractPlanWriters = (plan: string): string[] => sharedParser.extractPlanWriters(plan);

export function completedTasks(before: readonly string[], after: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const task of after) counts.set(task, (counts.get(task) ?? 0) + 1);
  const done: string[] = [];
  for (const task of before) {
    const left = counts.get(task) ?? 0;
    if (left > 0) counts.set(task, left - 1);
    else done.push(task);
  }
  return done;
}

export function activeSlice(plan: string): PlanSlice | undefined {
  try {
    return sharedParser.parseNextSlice(plan).nextSlice ?? undefined;
  } catch {
    return undefined;
  }
}

export function sliceTaskProgress(plan: string, sliceNumber: number): TaskProgress | undefined {
  let inside = false;
  let task: { number: number; title: string; checks: number; pending: boolean } | undefined;
  let done = 0;
  let total = 0;
  let next: TaskProgress["next"];
  for (const line of unfencedLines(plan)) {
    if (/^### Slice\b|^## /.test(line)) {
      if (inside) break;
      inside = Number(/^### Slice (\d+):\s*\S/.exec(line)?.[1]) === sliceNumber;
    } else if (inside && /^### /.test(line)) {
      const heading = /^### Task (\d+):\s*(.+)$/.exec(line);
      const number = Number(heading?.[1]);
      const title = heading?.[2].trim();
      task = title && Number.isSafeInteger(number) && number > 0
        ? { number, title, checks: 0, pending: false }
        : undefined;
    } else if (inside && /^\s*- \[[ xX]\] .+$/.test(line)) {
      if (!task) return undefined;
      if (task.checks++ === 0) {
        total++;
        done++;
      }
      if (!task.pending && /^\s*- \[ \] /.test(line)) {
        task.pending = true;
        done--;
        next ??= { number: task.number, title: task.title };
      }
    }
  }
  return total ? { done, total, ...(next && { next }) } : undefined;
}

function assertCommonPlanRules(lines: readonly string[], modelIds: readonly string[], nested: boolean): void {
  if (nested) throw new Error("Nested stage-runner is not allowed");
  if (modelIds.slice(0, 2).includes(modelIds[2])) throw new Error("Choose an independent verifier");
  let inPostPublication = false;
  for (const line of lines) {
    if (/^## /.test(line)) inPostPublication = /^## Post-publication validation\b/i.test(line);
    if (/^### Slice 0+(?=:|\s*$)/.test(line)) throw new Error("Slice 0 is invalid; slice numbers must be positive");
    if (inPostPublication && /^\s*- \[[ xX]\] /.test(line)) {
      throw new Error("Post-publication validation must use plain bullets, not checkboxes");
    }
  }
}

export function preflight(plan: string, modelIds: readonly string[], nested: boolean): void {
  const lines = unfencedLines(plan);
  assertCommonPlanRules(lines, modelIds, nested);
  if (
    !lines.some((line) => /^\s*- \[ \] .+$/.test(line)) ||
    lines.some((line) => /^\*\*(?:In progress|Execution writer)\b/i.test(line)) ||
    lines.some((line) => /^\s*- \[[^ ]\] /.test(line))
  ) {
    throw new Error("Start before the first plan task; finish started plans manually or pass --continue");
  }
}

export function preflightContinue(
  plan: string,
  modelIds: readonly string[],
  nested: boolean,
  extraPriorWriters: readonly string[] = [],
): { startStage: "execute" | "simplify"; writers: string[] } {
  const lines = unfencedLines(plan);
  assertCommonPlanRules(lines, modelIds, nested);
  if (lines.some((line) => /^\s*\*\*In progress\b/i.test(line))) {
    throw new Error("Cannot continue: plan has an **In progress** marker");
  }

  const writers = [...new Set([...extractPlanWriters(plan), ...extraPriorWriters])];
  if (writers.includes(modelIds[2])) {
    throw new Error("Choose an independent verifier who did not write earlier slices of this plan");
  }

  const remaining = unchecked(plan);
  if (remaining.length > 0) {
    if (!sliceBoundary(plan)) {
      throw new Error(
        "Cannot continue: plan must be at a clean completed slice boundary with remaining slices",
      );
    }
    return { startStage: "execute", writers };
  }

  if (!lines.some((line) => /^\s*- \[[xX]\] /.test(line))) {
    throw new Error("Cannot continue: plan has no completed tasks");
  }
  return { startStage: "simplify", writers };
}

export function sliceBoundary(plan: string): boolean {
  const active = activeSlice(plan);
  let inSlice = false;
  let later = false;
  let completed = false;
  for (const line of unfencedLines(plan)) {
    if (/^## /.test(line)) inSlice = false;
    if (/^### Slice\b/.test(line)) {
      const number = Number(/^### Slice (\d+):\s*\S/.exec(line)?.[1]);
      if (!Number.isSafeInteger(number) || number <= 0) return false;
      inSlice = true;
      if (number === active?.number) later = true;
    }
    if (
      /^\s*\*\*In progress\b/i.test(line) ||
      (/^\s*\*\*Execution writer\b/i.test(line) && (!inSlice || later))
    ) {
      return false;
    }
    if (/^\s*- \[[^ ]\] /.test(line)) {
      if (!inSlice || later || !/^\s*- \[[xX]\] /.test(line)) return false;
      completed = true;
    }
    if (/^\s*- \[ \] /.test(line) && (!inSlice || !later)) return false;
  }
  return completed && later;
}
