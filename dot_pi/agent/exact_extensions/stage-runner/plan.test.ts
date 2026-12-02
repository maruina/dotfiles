import assert from "node:assert/strict";
import test from "node:test";
import {
  activeSlice,
  completedTasks,
  extractPlanWriters,
  preflight,
  preflightContinue,
  sliceBoundary,
  sliceTaskProgress,
  unchecked,
  unfencedLines,
} from "./plan.ts";

const SAMPLE_PLAN = `# Demo Plan

### Slice 1: Foundation
### Task 1: Add store
- [ ] Create SQLite schema
- [ ] Add unit tests

### Task 2: Wire engine
- [ ] Add loop

### Slice 2: Polish
### Task 3: Docs
- [ ] Update README

## Post-publication validation
- Verify in staging
`;

test("plan helpers parse slices, tasks, checkboxes, and ignore fenced code blocks", () => {
  const withFence = `${SAMPLE_PLAN}\n\`\`\`md\n- [ ] Not a real task\n\`\`\`\n`;
  assert.equal(unchecked(withFence).length, 4);
  assert.deepEqual(activeSlice(withFence), { number: 1, title: "Foundation" });
  assert.deepEqual(sliceTaskProgress(withFence, 1), {
    done: 0,
    total: 2,
    next: { number: 1, title: "Add store" },
  });
  assert.ok(!unfencedLines(withFence).some((l) => l.includes("Not a real task")));
});

test("preflight enforces independent verifier, unstarted state, and post-publication bullets", () => {
  assert.doesNotThrow(() => preflight(SAMPLE_PLAN, ["a/1", "b/2", "c/3"], false));
  assert.throws(() => preflight(SAMPLE_PLAN, ["a/1", "b/2", "a/1"], false), /independent verifier/);
  assert.throws(() => preflight(SAMPLE_PLAN, ["a/1", "b/2", "c/3"], true), /Nested/);
  assert.throws(
    () => preflight(SAMPLE_PLAN.replace("- Verify in staging", "- [ ] Verify in staging"), ["a/1", "b/2", "c/3"], false),
    /plain bullets/,
  );
  assert.throws(
    () => preflight(SAMPLE_PLAN.replace("- [ ] Create SQLite schema", "- [x] Create SQLite schema"), ["a/1", "b/2", "c/3"], false),
    /Start before the first plan task/,
  );
});

test("sliceBoundary and completedTasks detect clean slice completion", () => {
  const afterSlice1 = SAMPLE_PLAN
    .replace("- [ ] Create SQLite schema", "- [x] Create SQLite schema")
    .replace("- [ ] Add unit tests", "- [x] Add unit tests")
    .replace("- [ ] Add loop", "- [x] Add loop");
  assert.equal(sliceBoundary(afterSlice1), true);
  assert.deepEqual(activeSlice(afterSlice1), { number: 2, title: "Polish" });
  assert.equal(completedTasks(unchecked(SAMPLE_PLAN), unchecked(afterSlice1)).length, 3);

  const partialSlice1 = SAMPLE_PLAN.replace("- [ ] Create SQLite schema", "- [x] Create SQLite schema");
  assert.equal(sliceBoundary(partialSlice1), false);
});

test("extractPlanWriters and preflightContinue validate clean slice boundaries, simplify-ready plans, and writer independence", () => {
  const afterSlice1 =
    SAMPLE_PLAN
      .replace("- [ ] Create SQLite schema", "- [x] Create SQLite schema")
      .replace("- [ ] Add unit tests", "- [x] Add unit tests")
      .replace("- [ ] Add loop", "- [x] Add loop\n**Execution writer:** `anthropic/claude-opus-4-6`");

  assert.deepEqual(extractPlanWriters(afterSlice1), ["anthropic/claude-opus-4-6"]);
  assert.deepEqual(preflightContinue(afterSlice1, ["openai/gpt-5.4", "openai/gpt-5.4", "google/gemini-4-neon"], false), {
    startStage: "execute",
    writers: ["anthropic/claude-opus-4-6"],
  });

  // Verifier matching plan writer is rejected
  assert.throws(
    () => preflightContinue(afterSlice1, ["openai/gpt-5.4", "openai/gpt-5.4", "anthropic/claude-opus-4-6"], false),
    /did not write earlier slices/,
  );

  // Verifier matching extra prior writer (from SQLite history) is rejected
  assert.throws(
    () => preflightContinue(afterSlice1, ["openai/gpt-5.4", "openai/gpt-5.4", "google/gemini-4-neon"], false, ["google/gemini-4-neon"]),
    /did not write earlier slices/,
  );

  // Partial slice is rejected
  const partial = SAMPLE_PLAN.replace("- [ ] Create SQLite schema", "- [x] Create SQLite schema");
  assert.throws(
    () => preflightContinue(partial, ["a/1", "b/2", "c/3"], false),
    /clean completed slice boundary/,
  );

  // All tasks checked -> starts at simplify
  const allDone = afterSlice1.replace("- [ ] Update README", "- [x] Update README");
  assert.deepEqual(preflightContinue(allDone, ["a/1", "b/2", "c/3"], false), {
    startStage: "simplify",
    writers: ["anthropic/claude-opus-4-6"],
  });
});
