// Shared Markdown plan parser used by both exact_scripts/lifecycle-git.mjs and exact_extensions/stage-runner/plan.ts.

export function unfencedLinesWithNumbers(plan) {
  const result = [];
  let fence = null;
  const raw = plan.split(/\r?\n/);
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i];
    // deliberate: Scan top-level Markdown only. Use a Markdown parser if plans need nested fences.
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (marker && marker[1].startsWith(fence) && !marker[2].trim()) fence = null;
      continue;
    }
    if (marker && (marker[1][0] === "~" || !marker[2].includes("`"))) {
      fence = marker[1];
      continue;
    }
    result.push({ line, lineNumber: i + 1 });
  }
  return result;
}

export function unfencedLines(plan) {
  return unfencedLinesWithNumbers(plan).map((entry) => entry.line);
}

export function unchecked(plan) {
  return unfencedLines(plan).filter((line) => /^\s*- \[ \] .+$/.test(line));
}

export function parseNextSlice(plan) {
  let grouped = false;
  let currentSlice = null;
  let nextSlice = null;
  let remainingCount = 0;
  for (const { line } of unfencedLinesWithNumbers(plan)) {
    if (/^## /.test(line)) {
      currentSlice = null;
    } else if (/^### Slice 0+(?=:|\s*$)/.test(line)) {
      throw new Error("Slice 0 is invalid; slice numbers must be positive");
    } else if (/^### Slice\b/.test(line)) {
      const m = /^### Slice (\d+):\s*(.+)$/.exec(line);
      if (m) {
        grouped = true;
        const number = Number(m[1]);
        const title = m[2].trim();
        currentSlice = title && Number.isSafeInteger(number) && number > 0 ? { number, title } : null;
      } else {
        currentSlice = null;
      }
    } else if (/^\s*- \[ \] .+$/.test(line)) {
      remainingCount++;
      if (!nextSlice && currentSlice) nextSlice = currentSlice;
    }
  }
  return { grouped, nextSlice, remainingCount };
}

export function extractPlanWriters(plan) {
  const writers = new Set();
  for (const line of unfencedLines(plan)) {
    const match = /^\s*\*\*Execution writer:\*\*\s*`?([^/\s`]+\/[^\s`]+)`?/.exec(line);
    if (match?.[1]) writers.add(match[1]);
  }
  return [...writers];
}
