import { strict as assert } from "node:assert";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { formatSkillsForPrompt, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import { isIgnored, loadSkillIgnore, spliceSkillsBlock } from "./_ignores.ts";

describe("skillignore loader", () => {
  let cwd: string;
  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "context-kit-ignores-"));
    mkdirSync(join(cwd, ".pi"), { recursive: true });
  });
  afterEach(() => rmSync(cwd, { recursive: true, force: true }));

  it("returns absent filter when .pi/skillignore is missing", () => {
    const filter = loadSkillIgnore(cwd);
    assert.equal(filter.absent, true);
    assert.equal(filter.diagnostic, null);
    assert.equal(filter.ignores(join(cwd, "skills/foo/SKILL.md")), false);
  });

  it("loads patterns and filters matching paths", () => {
    writeFileSync(join(cwd, ".pi/skillignore"), "skills/figma/**\n");
    const filter = loadSkillIgnore(cwd);
    assert.equal(filter.absent, false);
    assert.equal(filter.diagnostic, null);
    assert.equal(filter.ignores(join(cwd, "skills/figma/SKILL.md")), true);
    assert.equal(filter.ignores(join(cwd, "skills/review/SKILL.md")), false);
  });

  it("returns fail-open filter with diagnostic on read error", () => {
    // Create a directory where the file should be — readFileSync will throw EISDIR
    mkdirSync(join(cwd, ".pi", "skillignore"), { recursive: true });
    const filter = loadSkillIgnore(cwd);
    assert.equal(filter.absent, false);
    assert.ok(filter.diagnostic);
    assert.equal(filter.ignores(join(cwd, "skills/foo/SKILL.md")), false);
  });

  it("returns false for paths outside cwd", () => {
    writeFileSync(join(cwd, ".pi/skillignore"), "**\n");
    const filter = loadSkillIgnore(cwd);
    assert.equal(filter.ignores("/elsewhere/skills/foo/SKILL.md"), false);
  });

  it("honours negations (gitignore-style allow-after-deny)", () => {
    // Per gitignore semantics, once a parent directory is excluded, files
    // under it can't be re-included. To deny-by-default with an exception,
    // use `*` (one-level) on the parent and negate the specific subdir.
    writeFileSync(join(cwd, ".pi/skillignore"), ["skills/*", "!skills/review"].join("\n"));
    const filter = loadSkillIgnore(cwd);
    assert.equal(filter.ignores(join(cwd, "skills/figma/SKILL.md")), true);
    assert.equal(filter.ignores(join(cwd, "skills/review/SKILL.md")), false);
  });
});

describe("isIgnored", () => {
  let cwd: string;
  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "context-kit-isignored-"));
    mkdirSync(join(cwd, ".pi"), { recursive: true });
  });
  afterEach(() => rmSync(cwd, { recursive: true, force: true }));

  it("returns false when matcher is null", () => {
    assert.equal(isIgnored(null, join(cwd, "AGENTS.md"), cwd), false);
  });

  it("returns false for paths outside cwd, even if patterns would match", () => {
    writeFileSync(join(cwd, ".pi/skillignore"), "**/AGENTS.md\n");
    const filter = loadSkillIgnore(cwd);
    assert.equal(filter.ignores("/elsewhere/AGENTS.md"), false);
  });
});

describe("spliceSkillsBlock", () => {
  let cwd: string;
  let skillsDir: string;
  let skills: Awaited<ReturnType<typeof loadSkillsFromDir>["skills"]>;

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "context-kit-splice-"));
    skillsDir = join(cwd, ".claude", "skills");
    for (const name of ["alpha", "beta"]) {
      mkdirSync(join(skillsDir, name), { recursive: true });
      writeFileSync(
        join(skillsDir, name, "SKILL.md"),
        `---\nname: ${name}\ndescription: The ${name} skill.\n---\n\nBody of ${name}.\n`,
      );
    }
    skills = loadSkillsFromDir({ dir: skillsDir, source: "test" }).skills;
    assert.equal(skills.length, 2);
  });
  afterEach(() => rmSync(cwd, { recursive: true, force: true }));

  const promptWith = (fileReadTool: "read" | "bash" | "indirect") =>
    `# System\n\n<skills>\n${formatSkillsForPrompt(skills, fileReadTool).trim()}\n</skills>\n\n<cwd>/tmp</cwd>`;

  it("removes only the ignored skill from a rendered prompt", () => {
    const prompt = promptWith("read");
    const beta = skills.find((skill) => skill.name === "beta")!;
    const result = spliceSkillsBlock({
      systemPrompt: prompt,
      skills,
      selectedTools: ["read", "bash"],
      hiddenTools: [],
      ignores: (filePath) => filePath === beta.filePath,
    });
    assert.ok(result);
    assert.ok(result.includes("alpha"));
    assert.ok(!result.includes("The beta skill"));
    assert.ok(result.includes("<skills>"));
    // The untouched prefix survives byte-for-byte.
    assert.ok(result.startsWith("# System\n\n<skills>\n"));
  });

  it("returns undefined when no skill matches", () => {
    assert.equal(
      spliceSkillsBlock({
        systemPrompt: promptWith("read"),
        skills,
        selectedTools: ["read", "bash"],
        hiddenTools: [],
        ignores: () => false,
      }),
      undefined,
    );
  });

  it("returns undefined for an empty skill list", () => {
    assert.equal(
      spliceSkillsBlock({
        systemPrompt: promptWith("read"),
        skills: [],
        selectedTools: ["read", "bash"],
        hiddenTools: [],
        ignores: () => true,
      }),
      undefined,
    );
  });

  it("returns undefined when no reader tool is available", () => {
    assert.equal(
      spliceSkillsBlock({
        systemPrompt: promptWith("read"),
        skills,
        selectedTools: ["edit"],
        hiddenTools: [],
        ignores: () => true,
      }),
      undefined,
    );
  });

  it("splices the indirect variant when readers are hidden but reachable", () => {
    const prompt = promptWith("indirect");
    const alpha = skills.find((skill) => skill.name === "alpha")!;
    const result = spliceSkillsBlock({
      systemPrompt: prompt,
      skills,
      selectedTools: ["read", "edit"],
      hiddenTools: ["read"],
      ignores: (filePath) => filePath === alpha.filePath,
    });
    assert.ok(result);
    assert.ok(!result.includes("The alpha skill"));
    assert.ok(result.includes("The beta skill"));
  });
});
