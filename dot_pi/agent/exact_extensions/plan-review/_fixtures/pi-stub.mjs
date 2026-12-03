import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import path from "node:path";

const args = process.argv.slice(2);
const arg = (name) => args[args.indexOf(name) + 1];
const mode = process.env.PLAN_REVIEW_STUB_MODE || "clean";
const cwd = process.cwd();
const sessionDir = arg("--session-dir");
const sessionId = "sess-plan-review-" + Date.now();
const provider = mode === "provenance" ? "anthropic" : arg("--provider");
const model = mode === "provenance" ? "claude-opus-5-5" : arg("--model");
fs.mkdirSync(sessionDir, { recursive: true });
fs.writeFileSync(
  path.join(sessionDir, sessionId + ".jsonl"),
  [
    { type: "session", id: sessionId, cwd },
    { type: "message", message: { role: "assistant", provider, model } },
  ].map((row) => JSON.stringify(row)).join("\n") + "\n",
);
fs.writeFileSync(path.join(sessionDir, "..", "argv.json"), JSON.stringify(args));

const emit = (obj) => process.stdout.write(JSON.stringify(obj) + "\n");
emit({ type: "session", id: sessionId });
emit({ type: "agent_start" });
emit({ type: "turn_start" });

if (mode === "hang") {
  setInterval(() => {}, 1000);
} else {
  const blob = execFileSync("git", ["rev-parse", "HEAD:plans/demo/plan.md"], { cwd, encoding: "utf8" }).trim();
  const finding = {
    severity: "high",
    category: "factual-or-structural",
    title: "Missing file",
    evidence: "plans/demo/plan.md:3",
    why: "The task edits a file that does not exist",
    suggestedFix: "Point the task at app.ts",
  };
  if (mode === "dirty") fs.writeFileSync(path.join(cwd, "scratch.txt"), "x\n");
  if (mode === "commit") execFileSync("git", ["commit", "--allow-empty", "-m", "chore: mutate"], { cwd });
  const payload = {
    schemaVersion: 1,
    stage: process.env.PI_STAGE_RUNNER_STAGE,
    summary:
      mode === "notes"
        ? `Reviewed plan — no blockers.\r\n\r\n- Checked FTS5.\n- Checked \x1b[31mSQLite\x1b[0m.\n${"x".repeat(500)}`
        : "Reviewed plan",
    reviewedBlob: mode === "wrong-blob" ? "c".repeat(40) : blob,
    findings:
      mode === "blocking"
        ? [finding]
        : mode === "notes"
          ? [
              { ...finding, severity: "medium", title: "Vague step" },
              { ...finding, severity: "low", category: "architectural-or-scope", title: "Naming" },
            ]
          : [],
  };
  if (mode !== "no-handoff") {
    emit({
      type: "tool_execution_end",
      toolCallId: "tc-1",
      toolName: "submit_stage_handoff",
      isError: false,
      result: { content: [{ type: "text", text: "Submitted" }], details: { stage: payload.stage, payload } },
    });
  }
  emit({ type: "turn_end" });
  emit({ type: "message_end", message: { role: "assistant", content: [{ type: "text", text: "Done" }] } });
  emit({ type: "agent_settled", aborted: false });
}
