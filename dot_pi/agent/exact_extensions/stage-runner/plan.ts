import type { PlanSlice, TaskProgress } from "../_shared/stage-ui.ts";

export function unfencedLines(plan: string): string[] {
  const lines: string[] = [];
  let fence: string | undefined;
  for (const line of plan.split(/\r?\n/)) {
    // deliberate: Scan top-level Markdown only. Use a Markdown parser if plans need nested fences.
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (marker && (marker[1][0] === "~" || !marker[2].includes("`"))) {
      fence = marker[1];
      continue;
    }
    lines.push(line);
  }
  return lines;
}

export const unchecked = (plan: string): string[] =>
  unfencedLines(plan).filter((line) => /^\s*- \[ \] .+$/.test(line));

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
  let slice: PlanSlice | undefined;
  for (const line of unfencedLines(plan)) {
    if (/^### Slice\b|^## /.test(line)) {
      const heading = /^### Slice (\d+):\s*(.+)$/.exec(line);
      const number = Number(heading?.[1]);
      const title = heading?.[2].trim();
      slice = title && Number.isSafeInteger(number) && number > 0 ? { number, title } : undefined;
    } else if (slice && /^\s*- \[ \] .+$/.test(line)) {
      return slice;
    }
  }
  return undefined;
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

export function preflight(plan: string, modelIds: readonly string[], nested: boolean): void {
  if (nested) throw new Error("Nested stage-runner is not allowed");
  if (modelIds.slice(0, 2).includes(modelIds[2])) throw new Error("Choose an independent verifier");
  const lines = unfencedLines(plan);
  let inPostPublication = false;
  for (const line of lines) {
    if (/^## /.test(line)) inPostPublication = /^## Post-publication validation\b/i.test(line);
    if (/^### Slice 0+(?=:|\s*$)/.test(line)) throw new Error("Slice 0 is invalid; slice numbers must be positive");
    if (inPostPublication && /^\s*- \[[ xX]\] /.test(line)) {
      throw new Error("Post-publication validation must use plain bullets, not checkboxes");
    }
  }
  if (
    !lines.some((line) => /^\s*- \[ \] .+$/.test(line)) ||
    lines.some((line) => /^\*\*(?:In progress|Execution writer)\b/i.test(line)) ||
    lines.some((line) => /^\s*- \[[^ ]\] /.test(line))
  ) {
    throw new Error("Start before the first plan task; finish started plans manually");
  }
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
