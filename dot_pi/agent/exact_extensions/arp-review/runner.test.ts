import assert from "node:assert/strict";
import test from "node:test";
import { partitionFindingFixes } from "../_shared/arp.ts";
import { parseArpReviewArgs } from "./runner.ts";

const SHA = "b".repeat(40);

test("parseArpReviewArgs parses PR URL and --max-heads bounds", () => {
  assert.deepEqual(parseArpReviewArgs(""), { maxHeads: 5 });
  assert.deepEqual(parseArpReviewArgs("--max-heads 3"), { maxHeads: 3 });
  assert.deepEqual(
    parseArpReviewArgs("https://github.com/ddoghq/computecla/pull/12 --max-heads=8"),
    { maxHeads: 8, prUrl: "https://github.com/ddoghq/computecla/pull/12" },
  );
  assert.throws(() => parseArpReviewArgs("--max-heads 0"), /from 1 to 10/);
  assert.throws(() => parseArpReviewArgs("--max-heads 11"), /from 1 to 10/);
  assert.throws(() => parseArpReviewArgs("not-a-url"), /Use \/arp-review/);
});

test("partitionFindingFixes separates fixed and needs-operator entries and rejects missing/unknown IDs", () => {
  const open = [
    { id: 10, reviewedSha: SHA, filePath: "a.ts", startLine: 1, endLine: 2, body: "bug" },
    { id: 11, reviewedSha: SHA, filePath: "b.ts", startLine: 3, endLine: 4, body: "question" },
  ];
  const res = partitionFindingFixes(
    [
      { id: 10, disposition: "fixed", fixSha: SHA, changeSummary: "Fixed bug" },
      { id: 11, disposition: "needs-operator", reason: "Product decision" },
    ],
    open,
  );
  assert.equal(res.fixes.length, 1);
  assert.equal(res.needsOperator.length, 1);
  assert.equal(res.fixes[0].id, 10);
  assert.equal(res.needsOperator[0].id, 11);

  assert.throws(
    () => partitionFindingFixes([{ id: 10, disposition: "fixed", fixSha: SHA, changeSummary: "x" }], open),
    /Missing finding IDs.*11/,
  );
  assert.throws(
    () => partitionFindingFixes([{ id: 99, disposition: "needs-operator", reason: "x" }], open),
    /Unknown finding ID/,
  );
});
