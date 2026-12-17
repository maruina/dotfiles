import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const agentDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const promptsDir = existsSync(path.join(agentDir, "exact_prompts"))
  ? path.join(agentDir, "exact_prompts")
  : path.join(agentDir, "prompts");
const scriptsDir = existsSync(path.join(agentDir, "exact_scripts"))
  ? path.join(agentDir, "exact_scripts")
  : path.join(agentDir, "scripts");
const skillsDirs = ["exact_skills", "exact_skills_work", "exact_skills_personal", "skills", "skills_work", "skills_personal"]
  .map((dir) => path.join(agentDir, dir))
  .filter((dir) => existsSync(dir));

function prompt(name) {
  return readFileSync(path.join(promptsDir, name), "utf8");
}

function allPrompts() {
  return readdirSync(promptsDir)
    .filter((name) => name.endsWith(".md"))
    .sort();
}

function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  return match ? match[1] : null;
}

test("every prompt has valid frontmatter, expands $ARGUMENTS when hinted, and stays within size budget", () => {
  const MAX_PROMPT_BYTES = 28 * 1024;
  for (const name of allPrompts()) {
    const text = prompt(name);
    const fm = parseFrontmatter(text);
    assert.ok(fm !== null, `${name}: missing YAML frontmatter`);
    assert.match(fm, /^description:\s*\S+/m, `${name}: missing frontmatter description`);
    if (/^argument-hint:/m.test(fm)) {
      assert.ok(text.includes("$ARGUMENTS"), `${name}: defines argument-hint without $ARGUMENTS`);
    }
    const bytes = Buffer.byteLength(text, "utf8");
    assert.ok(bytes <= MAX_PROMPT_BYTES, `${name}: ${bytes} bytes exceeds ${MAX_PROMPT_BYTES}-byte budget`);
  }
});

test("every script path referenced in prompts exists", () => {
  const scriptRefRe = /scripts\/([a-zA-Z0-9_./-]+\.mjs)/g;
  for (const name of allPrompts()) {
    const text = prompt(name);
    for (const match of text.matchAll(scriptRefRe)) {
      const rel = match[1];
      const full = path.join(scriptsDir, rel);
      assert.equal(existsSync(full), true, `${name}: referenced script does not exist: scripts/${rel}`);
    }
  }
});

test("retired prompts and legacy migrations are absent and unreferenced", () => {
  for (const retired of ["compound.md", "pr-publish.md", "pr-review.md", "arp-review.md", "arp-fix.md"]) {
    assert.equal(existsSync(path.join(promptsDir, retired)), false, `retired prompt must be absent: ${retired}`);
  }
  const learn = prompt("learn.md");
  assert.doesNotMatch(learn, /Datadog\/Compound\/dotfiles-chezmoi-execute-template-profile\.md/);
  assert.doesNotMatch(learn, /\/compound\b/);
  const agents = readFileSync(path.join(agentDir, existsSync(path.join(agentDir, "AGENTS.md.tmpl")) ? "AGENTS.md.tmpl" : "AGENTS.md"), "utf8");
  assert.doesNotMatch(agents, /\/compound\b/);
});

test("1Password agent vault guidance renders only for the personal profile", {
  skip: !existsSync(path.join(agentDir, "AGENTS.md.tmpl")),
}, () => {
  const template = readFileSync(path.join(agentDir, "AGENTS.md.tmpl"), "utf8");
  const render = (profile) => execFileSync("chezmoi", [
    "--source", path.resolve(agentDir, "../.."),
    "--override-data", JSON.stringify({ profile }),
    "execute-template",
  ], { input: template, encoding: "utf8" });
  const personal = render("personal");
  const work = render("work");
  assert.match(personal, /## 1Password agent vault\n/);
  assert.match(personal, /OP_SERVICE_ACCOUNT_TOKEN/);
  assert.match(personal, /pi-agent-sa/);
  assert.doesNotMatch(work, /1Password agent vault|OP_SERVICE_ACCOUNT_TOKEN|pi-agent-sa|hp-gen8-ilo|retrostation/);
  assert.equal(personal.replace(/## 1Password agent vault\n[\s\S]*?(?=## Tool Use\n)/, ""), work);
});

test("stage-runner contract hooks match lifecycle prompts", () => {
  for (const name of ["execute.md", "simplify.md", "verify.md", "systematic-review.md"]) {
    assert.ok(prompt(name).includes("submit_stage_handoff"), `${name} must reference submit_stage_handoff`);
    assert.match(prompt(name), /Skip `resolve-worktree`/i, `${name} must skip resolve-worktree in stage-runner mode`);
  }
});

test("pr-address-feedback scopes review links to the selected review", () => {
  const text = prompt("pr-address-feedback.md");
  assert.match(text, /#pullrequestreview-ID/);
  assert.match(text, /pull_request_review_id/);
});

test("plan handoff offers /plan-review for committed plans", () => {
  assert.match(prompt("plan.md"), /offer `\/plan-review <absolute-path-to-plan\.md>`/);
});

test("read-only and safety-critical prompts declare <HARD-GATE> and required tool boundaries", () => {
  for (const name of ["brainstorm.md", "plan.md", "systematic-review.md", "execute.md", "simplify.md", "verify.md", "learn.md", "pr-validate.md", "troubleshoot.md", "handoff.md", "optimize.md", "disk-cleanup.md"]) {
    assert.ok(prompt(name).includes("<HARD-GATE>"), `${name} must include <HARD-GATE>`);
  }
  for (const name of ["execute.md", "verify.md"]) {
    const text = prompt(name);
    assert.doesNotMatch(text, /Datadog\/Learnings\.md/);
    assert.doesNotMatch(text, /learning-lookup/);
  }
  assert.match(prompt("verify.md"), /--base <ref>/);
  assert.match(prompt("weekly-summary.md"), /obsidian create/);
  for (const name of ["pr-create.md", "pr-update.md"]) {
    const text = prompt(name);
    assert.ok(text.includes("reviewable-pr-workflow"), `${name} must reference reviewable-pr-workflow`);
    assert.ok(text.includes("tool_search"), `${name} must discover ARP tools via tool_search`);
  }
});

test("shared PR body template establishes background before motivation and changes", () => {
  const policyPath = skillsDirs
    .map((dir) => path.join(dir, "reviewable-pr-workflow/references/pr-drafting.md"))
    .find((file) => existsSync(file));
  assert.ok(policyPath, "shared PR drafting policy is missing");
  const policy = readFileSync(policyPath, "utf8");
  const template = policy.match(/^```markdown\n([\s\S]*?)^```$/m)?.[1];
  assert.ok(template, "PR body template is missing");
  assert.deepEqual([...template.matchAll(/^## (.+)$/gm)].map((match) => match[1]), [
    "Background",
    "Motivation",
    "Changes",
    "Rollout & safety",
    "Tests",
  ]);
  assert.match(policy, /Start with normal behavior before the problem or fix/);
  assert.match(policy, /links support the explanation but do not replace it/);
  assert.match(policy, /two-month reader check/);
  for (const name of ["pr-create.md", "pr-update.md"]) {
    assert.match(prompt(name), /background-first/);
    assert.match(prompt(name), /two-month reader check/);
  }
  assert.match(prompt("pr-update.md"), /Preserve the background-first explanation/);
});

test("prompts wire deterministic helper scripts for each automated operation", () => {
  assert.match(prompt("execute.md"), /lifecycle-git\.mjs["']?\s+next-slice/);
  assert.match(prompt("pr-create.md"), /lifecycle-git\.mjs["']?\s+resolve-base/);
  assert.match(prompt("pr-validate.md"), /pr-validate-report\/workspace\.mjs/);
  assert.match(prompt("pr-validate.md"), /pr-validate-report\/render\.mjs/);
  assert.match(prompt("disk-cleanup.md"), /disk-cleanup\.mjs["']?\s+measure/);
  assert.match(prompt("disk-cleanup.md"), /disk-cleanup\.mjs["']?\s+scan-worktrees/);
  assert.match(prompt("weekly-summary.md"), /weekly-evidence\.mjs/);
  assert.match(prompt("learn.md"), /learn-evidence\.mjs/);
});

test("lifecycle prompts separate slice readiness from post-publication gates", () => {
  assert.match(prompt("plan.md"), /For each gate, name the first action it blocks and require evidence before that action/);
  assert.match(prompt("systematic-review.md"), /name the first action each blocks/);
  const execute = prompt("execute.md");
  assert.match(execute, /Stop and request an approved plan correction[^\n]*a task checkbox requires unavailable live credentials or depends on publication\/merge\/rollout/);
  assert.match(execute, /If a finding affects only a later slice or a post-publication gate, continue the current slice/);
  const verify = prompt("verify.md");
  assert.match(verify, /A missing pre-publication check or prerequisite returns `BLOCKED`/);
  assert.match(verify, /report it as pending and name the action that must not proceed/);
  assert.match(verify, /Treat `cost-router\/auto` as an explicit relaxed writer provenance/);
});

test("managed writer prompts use one slice writer location and require the handoff tool", () => {
  const execute = prompt("execute.md");
  assert.match(execute, /\*\*Execution writer:\*\* <id>` inside the completed slice/);
  assert.equal((execute.match(/\*\*Execution writer:/g) ?? []).length, 1);
  assert.match(execute, /Never commit .*\*\*In progress\*\*/);
  for (const name of ["execute.md", "simplify.md"]) {
    assert.doesNotMatch(prompt(name), /submit_stage_handoff`\s*\(or /, name);
  }
});

test("core skills referenced by lifecycle prompts exist in skill roots", () => {
  const requiredSkills = [
    "skill-loader",
    "codebase-research",
    "resolve-worktree",
    "feature-worktree",
    "reviewable-pr-workflow",
    "learning-lookup",
    "learning-candidates",
    "explain",
    "write",
  ];
  for (const name of requiredSkills) {
    const found = skillsDirs.some((dir) =>
      existsSync(path.join(dir, name, "SKILL.md")) || existsSync(path.join(dir, `exact_${name}`, "SKILL.md")),
    );
    assert.equal(found, true, `required skill missing: ${name}`);
  }
});
