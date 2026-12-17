---
description: Create a draft GitHub PR with a clear explanation of the change
argument-hint: "[--base <branch>] [context]"
---
# PR Create
Arguments: `$ARGUMENTS`

Create the first GitHub PR for the current branch. Use `/pr-update` when the branch already has a PR.

Load `skill-loader` first and follow its skill-selection rules. Read `reviewable-pr-workflow` before acting. It is the source of truth for PR bodies, history, stacks, and reporting. For stacked PRs, also read `github-stacks` and use GitHub's native stack workflow.

Creating a PR is the explicit side effect of this command. Create it as a draft.

## Phase 1: Establish PR state
Parse `--base <branch>`. All remaining arguments are task context.

If `--base` is absent, resolve it with `node "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/scripts/lifecycle-git.mjs" resolve-base` (`gh stack status` parent, open PR base, `origin/HEAD`, or `main`).

Follow the GitHub account-routing and login capture/restore rule in `AGENTS.md` (or use `gh-as`) before `gh` commands, then run:

```bash
git status --short
gh pr view --json number,url,title,body 2>/dev/null || true
git log --oneline "origin/$base..HEAD"
git diff --stat "origin/$base..HEAD"
git diff --name-only "origin/$base..HEAD"
```

If `gh pr view` finds a PR, stop and direct the user to `/pr-update`.

Handle uncommitted changes before creating the PR:
- Inspect enough of the diff to determine whether it belongs in this PR.
- If the user requested a commit, or the intended commit is clear from the task context and diff, stage only those files and create a Conventional Commit.
- If intent is unclear, propose a commit message and ask. Do not create a PR until the user answers.
- Leave unrelated changes unstaged and report them.

After committing intended changes, rerun the branch-diff commands. If the branch has no diff from `origin/$base`, stop: there is nothing to open.

Read repository guidance in the root and changed package directories. Locate relevant `plans/**/design.md` and `plans/**/plan.md` artifacts, OpenSpec proposals or specs, and linked issue context. Collect Jira keys and related cross-repo or sibling PR URLs from the branch name, commits, and plan or design docs so the draft can link to them where they help the reviewer.

## Phase 2: Prepare a reviewable change
Read the significant diff and relevant design artifacts. Build the explanation from the problem, behavior, design choices, and representative examples, following `reviewable-pr-workflow`. Identify tests and supporting evidence. Ignore generated files unless they are needed to understand or verify the change.

Before writing the description, run the `## Pre-description check` in `reviewable-pr-workflow` against the full diff, task context, proposal or spec, and linked issue.

Apply the split and commit-story guidance in `reviewable-pr-workflow`:
- If the change should be a stack, propose the stack and ask before restructuring it.
- If the change remains one PR but commits do not tell the review story, propose a one-commit-per-topic rewrite and ask before rewriting.
- After an approved rewrite, verify a clean working tree and that the final diff contains only intended changes.

## Phase 3: Push and create the draft PR
Draft the title and body in create mode using `## Shared PR drafting` in `reviewable-pr-workflow`. Use its background-first structure: establish normal behavior and dependencies, explain the concrete problem and why it matters, then describe the change. Apply its two-month reader check before publishing.

Before publishing the body, apply `## Reader check and visual assessment` from `reviewable-pr-workflow` (including reading `explain` and its `references/visual-assessment.md` to run the single Jev assessment on the drafted explanation, and loading `mermaid-best-practices` before authoring Mermaid).

For a native stack, run `gh stack submit` and capture the PR URLs and numbers it reports. Do not push or create the stack's PRs separately. Immediately after `gh stack submit`, draft and apply the full `reviewable-pr-workflow` body to each created PR with `gh pr edit <number> --body-file <temp-file>` so stacked PRs do not remain minimal stubs. For a standalone branch, push it and create a draft PR:

```bash
git push -u origin "$(git branch --show-current)"
gh pr create --draft
```

Before setting the final body, verify that the explanation, examples, and code references match the pushed branch.

For a native stack, confirm GitHub displays the full stack after submission. Do not add a manual stack-navigation block to PR bodies.

## Phase 4: Offer an ARP review
After creating the draft PR, offer an Agentic Review Platform (ARP) review if the `agentic-review` MCP server is available. Draft PRs are not reviewed automatically. Ask for explicit approval to request a review and ask whether to use `silent: true` (no GitHub comments or reactions). Creating a PR does not authorize an ARP write. If ARP is unavailable or needs sign-in, report that and do not block PR creation.

Only after approval:
- Discover the tools with `tool_search` and read the server instructions, subject to this command's approval limits.
- Read the PR's pushed head with `gh pr view <url> --json headRefOid` and call `agentic_review_get_status` for the same owner, repository, and PR number.
- Compare the returned `head_sha` with `headRefOid`. If they differ or the persisted head is absent, report that ARP has not captured the pushed head and stop the ARP step.
- Follow `allowed_action`: use `review_anyway` only for `REVIEW_ACTION_REVIEW_ANYWAY`, or `retry` only for `REVIEW_ACTION_RETRY`. Pass the returned `head_sha` as `expected_head_sha` and the user's chosen `silent` value to `agentic_review_request_review`. If no action is allowed, report the status without requesting a review. This tool cannot force a fresh review of an already completed head.
- Report the returned status and head, including whether an in-flight review was reused. Do not poll or wait for completion.

ARP writes affect production, and finding resolutions are permanent. Do not resolve findings or start a fix loop in this command; use a separate, explicit review task.

## Report
Report per the workflow skill, plus:
- **Skills loaded and used** per the `## Provenance record` section of the `skill-loader` skill;
- the ARP offer, approval, request result, or availability gap;
- the base branch;
- whether a stack was proposed;
- the explanation and examples included;
