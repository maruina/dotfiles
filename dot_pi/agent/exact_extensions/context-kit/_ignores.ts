import { formatSkillsForPrompt, type Skill } from "@earendil-works/pi-coding-agent";
import ignore, { type Ignore } from "ignore";
import { readFileSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

/**
 * Loaders + matchers for the `.pi/skillignore` file this extension recognises.
 * It is a gitignore-style allowlist (parsed by the `ignore` package) of paths
 * to exclude from the skill block in the system prompt:
 *
 *   - `.pi/skillignore` — filters skills from model invocation by their file
 *     path. Loaded once per extension runtime; failure is open (native
 *     catalog preserved).
 *
 * A missing file means no filter. An unreadable or invalid file also means no
 * filter, but produces one bounded diagnostic with a reload recovery
 * instruction.
 *
 * Paths handed to `isIgnored` are absolute; the helper computes the
 * gitignore-relative path internally and skips files outside cwd.
 */

export type IgnoreMatcher = Ignore;

/** Return true when a path relative to cwd is cwd itself or escapes cwd. */
export function isOutsideOrSameDirectory(relativePath: string): boolean {
  return (
    relativePath === "" ||
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  );
}

export interface SkillIgnoreFilter {
  readonly absent: boolean;
  readonly diagnostic: string | null;
  ignores(absolutePath: string): boolean;
}

export function loadSkillIgnore(cwd: string): SkillIgnoreFilter {
  const path = join(cwd, ".pi", "skillignore");
  let patterns: string;
  try {
    patterns = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === "ENOENT") {
      return { absent: true, diagnostic: null, ignores: () => false };
    }
    return {
      absent: false,
      diagnostic: `Cannot read ${path}: ${error instanceof Error ? error.message : String(error)}. Fix or remove the file and run /reload.`,
      ignores: () => false,
    };
  }
  try {
    const matcher = ignore().add(patterns);
    return {
      absent: false,
      diagnostic: null,
      ignores(absolutePath: string): boolean {
        const rel = relative(cwd, absolutePath);
        if (isOutsideOrSameDirectory(rel)) return false;
        return matcher.ignores(rel.split(sep).join("/"));
      },
    };
  } catch (error) {
    return {
      absent: false,
      diagnostic: `Cannot parse ${path}: ${error instanceof Error ? error.message : String(error)}. Fix the gitignore-style patterns and run /reload.`,
      ignores: () => false,
    };
  }
}

/**
 * Test whether `absPath` is ignored by `matcher`. Returns `false` when the
 * matcher is null (missing config), when the path is outside `cwd`, or when
 * the gitignore-style pattern set doesn't match. The `ignore` package
 * expects forward-slash POSIX-style paths relative to the gitignore root.
 */
export function isIgnored(matcher: IgnoreMatcher | null, absPath: string, cwd: string): boolean {
  if (!matcher) return false;
  const rel = relative(cwd, absPath);
  if (isOutsideOrSameDirectory(rel)) return false;
  return matcher.ignores(rel.split(sep).join("/"));
}

export type SkillsPromptOptions = {
  systemPrompt: string;
  skills: readonly Skill[];
  selectedTools: readonly string[];
  hiddenTools: readonly string[];
  ignores: (filePath: string) => boolean;
};

/**
 * Remove skills whose file path matches `ignores` from the skills block of a
 * rendered system prompt. Returns the new prompt, or undefined when nothing
 * changed: no skill matched, the prompt has no skill block, or the rendered
 * block could not be located (fail-open).
 *
 * The block is re-rendered with the same `skillFileReadTool` that
 * `buildSystemPromptSections` derives from the tool lists, so the splice
 * target matches the prompt text exactly.
 */
export function spliceSkillsBlock(input: SkillsPromptOptions): string | undefined {
  const { systemPrompt, skills, selectedTools, hiddenTools } = input;
  if (skills.length === 0) return undefined;
  const filteredSkills = skills.filter((skill) => !input.ignores(skill.filePath));
  if (filteredSkills.length === skills.length) return undefined;

  const readers: Array<"read" | "bash"> = ["read", "bash"];
  const declaredTools = selectedTools.filter((name) => !hiddenTools.includes(name));
  const skillFileReadTool = readers.find((tool) => declaredTools.includes(tool))
    ?? (readers.some((tool) => selectedTools.includes(tool)) ? "indirect" : undefined);
  if (!skillFileReadTool) return undefined;

  const originalBlock = formatSkillsForPrompt([...skills], skillFileReadTool).trim();
  const filteredBlock = formatSkillsForPrompt(filteredSkills, skillFileReadTool).trim();
  if (originalBlock.length === 0) return undefined;
  return systemPrompt.split(originalBlock).join(filteredBlock);
}
