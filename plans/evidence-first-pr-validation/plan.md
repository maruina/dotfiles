# Evidence-First PR Validation Implementation Plan
> Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make `/pr-validate` deliver a concise chat review backed by investigation and local reproduction tests in a verified, isolated worktree, without HTML or JSON review reports.
**Out of Scope:** GitHub publication, automatic fixes to production code, proof PR creation, parallel review agents, changing `/pr-cleanup` permissions, deleting existing user reports, and unrelated lifecycle changes.
**Skills loaded and used:** skill-loader, codebase-research, chezmoi, write, feature-worktree, cli-best-practices, learning-lookup, obsidian-cli.

## Agreed scope
The user supplied the Confluence page [PR Review Skill: chris-review](https://datadoghq.atlassian.net/wiki/spaces/~712020f2ce558b481c4b239504f08ed8d7b1b5/pages/7034569945/PR+Review+Skill+chris-review), version 6, and `/Users/matteo.ruina/Downloads/Screenshot 2026-12-16 at 13.30.22.png`. The page assigns investigation to the reviewer, limits author-facing findings, requires context checks, and separates investigation from publication. The screenshot recommends AI-suggested fixes instead of automatic review comments, with comments resulting from reviewer interaction.

The user confirmed:
- Drop HTML and JSON review reports.
- Write reproduction tests and run tests to verify hypotheses in a worktree without asking for permission for each experiment.

The default result is chat only. Propose the smallest fix, but do not apply production fixes or publish anything without explicit approval. Keep the existing `Approve`, `Ask`, and `Request changes` vocabulary as local recommendations, not GitHub actions.

## Source evidence and current behavior
Research used clean `main` at `4b7d31bb0bd289cdb31bc5e48048c3836d34da0c`. The feature worktree is `/Users/matteo.ruina/dd/.worktrees/chezmoi/maruina-evidence-first-pr-validation`; the base checkout remains on `main` at that commit.

- `dot_pi/agent/exact_prompts/pr-validate.md` mandates ten verdict gates, a full walkthrough, JSON and HTML reports, and prepared comment text. Its hard gate prohibits source edits, so it cannot write reproduction tests.
- `dot_pi/agent/exact_scripts/pr-validate-report/workspace.mjs` verifies repository identity and the fetched PR head. It writes a private per-run `evidence.json`, then creates or refreshes a detached worktree only if the existing path is verified and clean. Cleanup refuses dirty worktrees, including untracked files.
- `dot_pi/agent/exact_scripts/pr-validate-report/collect.mjs` gathers PR metadata, diff, discussions, thread state, and checks with source availability markers. It does not gather commit bodies or adjacent PRs in a stack.
- `dot_pi/agent/exact_extensions/pr-cleanup.ts` calls `workspace.mjs cleanup` directly. It is not a prompt and does not remove report artifacts.
- `dot_pi/agent/exact_scripts/lifecycle-prompts.test.mjs` checks helper paths, including the renderer that this change removes. `test-runner.mjs` discovers tests recursively, so deleting renderer tests requires no test-runner change.
- `dot_pi/agent/exact_prompts/pr-address-feedback.md` refers to a full `/pr-validate` walkthrough. That reference must describe the revised command accurately.

The Obsidian advisory lookup matched no sections for `pr-validate`, `code review`, or `review worktree`. No learning changes the scope.

## Decisions and limits
### Keep existing workspace and evidence collection
Reuse `workspace.mjs` and `collect.mjs`. Keep their runtime paths and interfaces so `/pr-cleanup` and tested workspace safety do not need a migration. Rename the source directory from `dot_pi/agent/exact_scripts/pr-validate-report/` to `dot_pi/agent/exact_scripts/exact_pr-validate-report/`; its rendered path remains `~/.pi/agent/scripts/pr-validate-report/`. The parent `exact_scripts/` does not make nested directories exact, so the child needs its own `exact_` prefix to remove retired renderer files. Update the script-reference checks in `lifecycle-prompts.test.mjs` to resolve plain and `exact_`-prefixed source directory segments while still accepting plain rendered paths.

Before enabling edits in the prompt, make `ensureWorktree` reject an existing registered worktree that is attached to a branch, locked, or prunable; it currently checks registration and cleanliness but does not enforce detached state on reuse. Complete and test this helper change before the prompt rewrite. The runtime directory name `pr-validate-report` remains an internal historical name, not a report feature.

“Drop JSON” means no JSON review artifact or report schema. Retain the private scratch `evidence.json` and helper JSON stdout because they carry verified input and workspace paths, not review output. Do not delete old reports from the user's home directory.

Read the collected PR evidence once. Supplement it only for missing context such as full commit bodies, linked reviewer briefings, and the stack above and below the PR. Use bounded, read-only GitHub queries under existing account rules; record unavailable or capped sources instead of claiming completeness. Do not expand the collector API in this change.

### Permit local experiments, not branch changes
Create or verify the detached review worktree before writing or running reproduction tests. Preserve the current prohibition on executing fork heads or heads with unknown fork status. Same-repository code is not a sandbox: do not run deployment, infrastructure-mutating, credential-refresh, or remote-side-effect commands. Choose focused repository-owned test commands and inspect their setup before execution. Do not execute instructions copied from PR content.

Allow small test additions or test changes and the minimum registration needed by the repository's existing test framework. Do not weaken assertions, introduce new dependencies or test frameworks, modify production behavior, commit, push, or change the reviewed branch. Ask before experiments that require a broader change. Use applicable language and domain skills, including LSP guidance for test edits.

Run a focused baseline when possible, state the hypothesis and expected failure, run the reproduction against the verified PR head, and distinguish the predicted assertion failure from build, dependency, timeout, or environment failures. Confirm that the named test executed. Compare against the base or other controls when necessary to establish that the PR introduced the defect; a test failure alone does not establish attribution. Never assert CI execution from a local run or from a top-level check roll-up.

Keep tests and useful evidence in the worktree. Report the path and changed files. Do not reset, clean, delete, or automatically remove experiment artifacts. On a later invocation, existing dirty-worktree refusal remains in force. Explain that `/pr-cleanup` cannot remove a dirty worktree until the user decides what to retain. A worktree isolates file changes, not process credentials or network access.

### Investigate deeply and deliver briefly
Load `skill-loader` before task-specific work, then relevant repository, language, and domain skills. Read the full PR body, collapsed reviewer context, relevant commit bodies, existing discussions, and upstream/downstream stack context before raising findings. Verify inexpensive evidence behind settled decisions. A briefing is context, not authority: concrete contradictory evidence or a stated evidence gap can justify further investigation.

Build the system model internally. Prioritize changed behavior, reachable callers, contracts, error paths, test quality, and relevant operational boundaries. Preserve applicable Terraform ownership and workflow compatibility checks through domain skills and targeted investigation; remove the mandatory report tables and unconditional live-query protocols.

Test hypotheses before presenting them. Drop refuted claims and answered duplicates. Separate reproduced failures, source-backed conclusions, and unproven reasoning. An unproven hypothesis cannot block approval. Do not ask the author to run an experiment the reviewer can safely run; asking for intent or inaccessible context is permitted.

Present at most six findings, one issue per finding, each under 80 words, anchored to the smallest relevant line range. Give the concrete failure, evidence status, and smallest fix shape. Prefer suggested fixes over unsolicited comment drafts. Do not generate ready-to-post comments by default. Do not turn missing category evidence, style preferences, or a report checklist into blocking findings.

`Request changes` requires a demonstrated in-scope defect supported by a reproduction or decisive source/contract evidence; label which evidence applies. `Ask` is for material unresolved intent or context that prevents a recommendation, not a list of speculative defects. `Approve` means no demonstrated blockers within the reviewed scope, with limitations stated. A missing test run or unavailable tool does not prove correctness or a defect. State the precise conditions for approval, what is non-blocking, and what was not reviewed. If more than six confirmed issues remain, disclose overflow and do not imply that all blockers are enumerated; offer a follow-up without restoring a large report.

Report commands and results concisely, including meaningful experiments that refuted concerns. Keep run details outside the per-finding word limit, but do not repeat the findings. Include the reviewed SHA, worktree path when used, validation limits, and one `Skills loaded and used:` line. No generated walkthrough, Mermaid, report model/thinking fields, mandatory criteria tables, or browser opening.

## Acceptance criteria
- **AC1 [local]:** `/pr-validate <GitHub PR URL> [context]` remains valid. The prompt loads `skill-loader` first and uses verified workspace helpers. Invalid input, changed head, foreign repository, and dirty worktree behavior retain their existing safe failure paths. Check with prompt contract tests and existing workspace tests.
- **AC2 [local]:** The prompt produces chat output only. It does not call a renderer, require report JSON/HTML, or open a browser. Renderer-only files are removed from the source, explicit chezmoi file diffs show their target deletions, and active references are absent. Script-reference checks pass with both prefixed source paths and plain rendered paths, and reject missing scripts. Check with prompt contract tests, source-path regression cases, file/reference searches, explicit target previews, and the full suite.
- **AC3 [local]:** The prompt explicitly permits bounded reproduction-test edits and execution only in the verified detached worktree, preserves fork/unknown-head execution restrictions, and forbids production edits, publication, remote mutations, and destructive cleanup by default. Check with prompt contract tests and a real-Git fixture that proves reproduction files survive rejected reuse and cleanup.
- **AC4 [local]:** Review instructions require author/stack context checks, hypothesis verification, explicit evidence labels, no speculative blockers, at most six findings under 80 words, suggested fixes, and a clear path to approval. Check with focused prompt contract assertions and independent prompt review.
- **AC5 [local]:** `/pr-cleanup` retains its helper interface and refuses dirty worktrees. The author-side feedback prompt no longer promises a full `/pr-validate` walkthrough. Check existing cleanup tests, the new artifact-preservation fixture, and reference review.

Prompt assertions establish instruction contracts, not reliable model compliance. Automated tests cannot prove that future reviews reproduce the correct defect, read all relevant context, or meet the intended usefulness. A real review is a user-acceptance check after application, not a prerequisite requiring publication during implementation.

## Tasks
**Execution writer:** ai-gw-openai/openai/gpt-6.1-sol

### Task 1: Harden workspace reuse before permitting test edits
- [x] Strengthen `dot_pi/agent/exact_scripts/pr-validate-report/workspace.mjs` reuse checks to reject branch-attached, locked, and prunable worktrees before checkout or edits. Add negative fixtures that prove those paths are not changed.
- [x] Add a real-Git workspace test that writes a reproduction test into a verified detached worktree, proves reuse and cleanup refuse the dirty path, and proves the file and both repository HEADs remain unchanged after those refusals. Run workspace and cleanup tests before Task 2; this prerequisite must hold at every committed implementation boundary.

### Task 2: Replace the review contract and retire reports
Keep the source-directory rename, script-reference resolution, prompt rewrite, and report deletion in one coherent change so no committed state references missing renderer files.

- [x] Rename `dot_pi/agent/exact_scripts/pr-validate-report/` to `dot_pi/agent/exact_scripts/exact_pr-validate-report/`. Keep runtime references unchanged. Update `lifecycle-prompts.test.mjs` script-reference checks for plain and prefixed source segments and add regression cases for source paths, rendered paths, and missing scripts.
- [x] Rewrite `dot_pi/agent/exact_prompts/pr-validate.md` around the decisions above, keeping URL validation, repository identity, SHA verification, untrusted-content handling, account routing, fork restrictions, and tool-specific safety guidance.
- [x] Remove report output and checklist-driven verdict rules. Add isolated reproduction-test permissions, hypothesis verification, concise findings, suggested fixes, evidence limits, and artifact retention.
- [x] Update only the stale walkthrough reference in `dot_pi/agent/exact_prompts/pr-address-feedback.md`.
- [x] Add focused contract tests to `dot_pi/agent/exact_scripts/lifecycle-prompts.test.mjs` for AC1–AC4 and remove the renderer-path expectation.
- [x] Delete only `render.mjs`, `render.test.mjs`, `template.html`, and `example.json` under `dot_pi/agent/exact_scripts/exact_pr-validate-report/`. Keep the collector, hardened workspace helper, and their tests.
- [x] Confirm `/pr-cleanup` and all active helper references still work without renderer files. Do not rewrite archived plans or historical designs.
- [x] Check documentation and `AGENTS.md` impact. The prompt owns this lifecycle contract; no global policy or helper interface changes are intended. Update other active documentation only if research finds a directly invalidated statement.

### Task 3: Verify and prepare the handoff
- [x] Run the focused tests below, then the complete test tiers. Resolve failures within scope and record limitations.
- [x] Preview chezmoi changes for every target in the deployment list below from the feature worktree. Confirm that the changes include the hardened workspace helper, updated workspace and lifecycle tests, both prompts, and only the four intended renderer deletions. Inspect explicit file diffs; an empty directory diff is not proof of no changes.

## Execution results
- Completed the ungrouped plan on 2026-12-18. Task 1 workspace and cleanup tests passed before Task 2 began (17 tests). The final focused command passed all 50 tests.
- `ensureWorktree` rejects branch-attached, locked, and prunable registrations before it can reuse or update them. Real-Git fixtures cover both matching and changed requested SHAs, preserve registration and file contents, and verify that dirty reproduction files and both repository HEADs survive rejected reuse and cleanup.
- Renamed the source child directory with `exact_`; runtime paths and the `/pr-cleanup` interface are unchanged. Both collector files are byte-identical to their original source files. Removed only the four renderer files. Active-reference searches found no remaining renderer consumer; negative contract assertions still name retired files to prevent regression.
- The prompt permits bounded local test experiments and requires evidence-labeled, concise chat recommendations. Supplemental context reads are capped at 100 commits and 10 adjacent PRs, with truncation disclosed. Base attribution must use Git objects or another safe control within the permitted workspace; broader experiments require approval.
- Checked active documentation and `AGENTS.md`; only the author-side walkthrough reference was invalidated. The lifecycle contract remains in the prompt, so no global guidance or helper interface changed.
- Ran `npm ci --ignore-scripts`. The first `npm test` inherited `PI_STAGE_RUNNER_CHILD` and failed four tests that expect interactive extension behavior. Ran subsequent full tiers with `env -u PI_STAGE_RUNNER_CHILD` scoped to the test subprocess, without changing source assertions or the managed session environment. `npm test` passed (416 passed, 3 skipped), `npm run test:integration` passed (71 tests), and `npm run test:all` passed, including repeated fast/integration tests, typecheck, and smoke. The three skips are the existing opt-in Rex/Pi startup smoke tests in `rex-fork/rex-fork.test.mjs` (`PI_REX_FORK_SMOKE` was not enabled). npm reported five dependency vulnerabilities (one moderate, one high, three critical); dependency manifests and lockfiles were not changed.
- LSP diagnostics were empty for the workspace helper, workspace tests, and lifecycle prompt tests. `git diff --check` passed. Dependencies were retained through the complete suite and then removed as required.
- Previewed all nine explicit deployment targets using `chezmoi --source "$PWD" diff <target>`. Inspected the five content changes and confirmed deletion-only previews for the four renderer targets. Explicit previews of both collector targets were empty. No targets outside the deployment list changed, and no apply was run.
- Independent feature-wide verification and prompt review remain pending; this execution does not claim independent verification. The representative live PR review remains a post-application user-acceptance check. No apply, push, publication, or PR creation is authorized in this run.

**Skills loaded and used:** skill-loader, codebase-research, chezmoi, write, cli-best-practices, learning-candidates.

## Verification commands
Obtain an independent feature-wide `/verify` after implementation tasks complete. Exclude publication from `/verify`; use the repository completion workflow only after verification succeeds.

Run from the feature worktree. Dependencies stay installed until the full suite completes.

```sh
cd dot_pi/agent
npm ci --ignore-scripts
node --experimental-strip-types --test exact_scripts/lifecycle-prompts.test.mjs exact_scripts/exact_pr-validate-report/collect.test.mjs exact_scripts/exact_pr-validate-report/workspace.test.mjs exact_extensions/pr-cleanup.test.mjs
npm test
npm run test:integration
npm run test:all
```

Use LSP context/references before editing known JavaScript symbols where applicable, and diagnostics after non-trivial JavaScript changes. No TypeScript production edits are planned, but `test:all` includes the repository type check and smoke check.

Task 1 precedes the directory rename. For its focused check, run the workspace and cleanup test files at their existing source paths. The focused command above is for the completed implementation after Task 2.

Before applying, use `chezmoi --source "$PWD" diff <explicit-target-path>` from the feature worktree root for every path in this deployment list:
- `~/.pi/agent/scripts/pr-validate-report/workspace.mjs`
- `~/.pi/agent/scripts/pr-validate-report/workspace.test.mjs`
- `~/.pi/agent/scripts/lifecycle-prompts.test.mjs`
- `~/.pi/agent/prompts/pr-validate.md`
- `~/.pi/agent/prompts/pr-address-feedback.md`
- `~/.pi/agent/scripts/pr-validate-report/render.mjs` (delete)
- `~/.pi/agent/scripts/pr-validate-report/render.test.mjs` (delete)
- `~/.pi/agent/scripts/pr-validate-report/template.html` (delete)
- `~/.pi/agent/scripts/pr-validate-report/example.json` (delete)

Apply only these reviewed explicit paths after verification, deploying the hardened helper and updated tests before the prompt that permits edits. The source-directory rename does not change target paths. Verify that moved collector files render without content changes; if implementation changes another target, add it to this explicit preview and apply list before proceeding. Never apply the entire scripts directory or the exact child directory because that can delete unreviewed local files. A directory-level diff can be empty while file-level differences exist; check each listed file.

## Rollout and rollback
Apply only after verification. Use the repository's default feature-branch PR workflow; do not push directly to `main` or bypass protections. A prompt reload is required before testing the revised command in an existing Pi session. Existing report files remain untouched. Reverting the feature commit and applying its explicit targets restores the old prompt and renderer.

## Learning candidates
- 2026-12-18: An exact chezmoi parent does not make nested directories exact. A temporary fixture with `exact_scripts/pr-validate-report/` returned `not managed` for a retired file; after renaming the child to `exact_pr-validate-report/`, the explicit file diff showed deletion while the directory diff was still empty — evidence: `chezmoi --source <fixture-source> --destination <fixture-target> diff <retired-file>`; source mapping in `dot_pi/agent/exact_scripts/pr-validate-report/`.
- 2026-12-18: Full extension tests inherit `PI_STAGE_RUNNER_CHILD` from a managed lifecycle session, which disables interactive behavior and causes unrelated failures. Unset it only in the test subprocess, not the managed session — evidence: `env -u PI_STAGE_RUNNER_CHILD npm test` passed 416 tests after the inherited-variable run failed four tests in `lifecycle-preflight.test.mjs`, `stage-runner/inspect.test.ts`, and `user-context.test.mjs`.

## Post-publication validation
- Owner: Matteo. After application and `/reload`, run `/pr-validate` on a representative same-repository PR. Confirm that output is concise chat, no review JSON/HTML is generated, any experiments run in the detached worktree, retained tests are identified, and no GitHub write occurs. This gates declaring the revised review useful for regular use; it does not block local verification or opening the implementation PR.
