---
description: Update an existing PR with a current explanation while preserving review-state discipline
argument-hint: "[context]"
---
# PR Update
Arguments: `$ARGUMENTS`

Update the current branch's existing GitHub PR after implementation or review feedback. Use `/pr-create` to open the first PR for a branch.

Load `skill-loader` first and follow its skill-selection rules. Read `reviewable-pr-workflow` before acting. It is the source of truth for PR bodies, history, stacks, and reporting. For stacked PRs, also read `github-stacks` and use GitHub's native stack workflow.

## Phase 1: Establish PR and review state
Follow the GitHub account-routing and login capture/restore rule in `AGENTS.md` (or use `gh-as`) before `gh` commands, then run:

```bash
gh pr view --json number,title,body,baseRefName,url,author,reviews,comments,latestReviews,reviewDecision
git status --short
```

Set `base` from the PR's `baseRefName`, then inspect:

```bash
git log --reverse --format="%H %s" "origin/$base..HEAD"
git diff --stat "origin/$base..HEAD"
git diff --name-status "origin/$base..HEAD"
```

Stop if the branch has no PR. Inspect uncommitted changes and commit only changes that belong in this PR; leave unrelated changes unstaged and report them.

Use the review-state and explicit-rewrite rules from `reviewable-pr-workflow`. Treat `$ARGUMENTS` as context about implementation, addressed feedback, title changes, or explicit rewrite intent. If rewrite intent after human review is ambiguous, ask before rewriting.

## Phase 2: Shape or preserve the branch
Before human review, improve the commit story when doing so makes review easier. After human review, preserve history by default and add follow-up commits. Use `--force-with-lease` for approved rewrites; never use plain `--force`.

For a stack, inspect affected descendants before rewriting. Restack and push only as allowed by the workflow skill. If a reviewed descendant would be rewritten without explicit approval, stop and ask.

## Phase 3: Refresh the PR title and body
Read the current body and final branch state. Preserve accurate handwritten content and replace stale generated content in place. This command is idempotent:
- keep at most one `## Lessons learned` and one `## Evidence` section;
- remove stale `## Changes since last review` content rather than accumulating a changelog;
- reassess the explanation and examples against the full PR diff and relevant review discussion, not only the latest commits;
- remove stale claims and refresh code references;
- preserve accurate user-written explanations and examples, updating them when behavior changes;
- remove any `## What to look for in this PR` section, preserving relevant constraints and unresolved decisions in the narrative;
- do not add a manual stack-navigation block; GitHub displays native stack navigation in the PR UI.

Treat the PR body as a coherent explanation of the final change, not a record of the implementation process. Preserve the background-first explanation of normal behavior, dependencies, and the concrete problem; update it when the final behavior changes. Do not replace useful context with a compressed diff summary or restore a reviewer checklist. Apply the shared drafting policy's two-month reader check before publishing.

Use `## Shared PR drafting` in `reviewable-pr-workflow` to refresh the body.

Before refreshing the description, run the `## Pre-description check` in `reviewable-pr-workflow` against the full diff, task context, relevant design artifacts, OpenSpec proposals or specs, and linked issue.

Before publishing the body, apply `## Reader check and visual assessment` from `reviewable-pr-workflow` (including reading `explain` and its `references/visual-assessment.md` to run the single Jev assessment on the drafted explanation, and loading `mermaid-best-practices` before authoring Mermaid).

Also reassess existing visuals against the full PR diff. Treat all existing Mermaid diagrams, tables, pseudocode blocks, and explanatory subsections in the current PR body as preserved by default, and apply surgical section-by-section updates instead of full-body rewrites. Preserve accurate handwritten visuals; update or remove stale generated visuals in place rather than appending duplicates. A prose assessment does not by itself justify deleting an accurate handwritten visual.

Before running `gh pr edit`, apply a shrink/deletion guard: if the refreshed body removes any existing Mermaid diagram, table, or top-level section, or substantially reduces the body length, verify that each removal maps to deleted code, superseded behavior, or redundant generated content that the shared drafting policy no longer calls for. Keep unique reviewer-relevant details in the remaining sections and preserve accurate handwritten content. Otherwise, restore the content or ask the user before overwriting.

If the title is stale, propose a replacement. Change it only when the user explicitly requested it or approves the proposal.

Write the body to a temporary file, push the branch as required by its review state, and update the PR:

```bash
gh pr edit <number> --body-file <temp-file>
```

Include `--title <new-title>` only after approval or an explicit title-update request.

## Phase 4: Check ARP status
After pushing any branch changes and updating the PR, check Agentic Review Platform (ARP) status if the `agentic-review` MCP server is available. Discover `agentic_review_get_status` with `tool_search` and read the server instructions, subject to this command's read-only limit. If ARP is unavailable or needs sign-in, report that and do not block the PR update.

Read the PR's pushed head with `gh pr view <number> --json headRefOid`, then call `agentic_review_get_status` for the same owner, repository, and PR number. Compare the returned `head_sha` with `headRefOid`:
- If they match, report ARP's status for that head. Distinguish queued, running, failed, skipped, paused, and completed reviews; do not describe missing or unfinished reviews as clean.
- If they differ or the persisted head is absent, report the ARP status as stale or unavailable for the pushed head. Do not present an older result as validation of the updated PR.

Do not request or retry a review, even if the server instructions recommend it. Do not resolve findings or start a fix loop. Those operations write production state, and finding resolutions are permanent; use a separate, explicit review task. Do not poll or wait for completion.

## Report
Report per the workflow skill, plus:
- **Skills loaded and used** per the `## Provenance record` section of the `skill-loader` skill;
- the ARP status, reviewed head compared with the pushed head, or availability gap;
- title and generated-section changes;
- explanations and examples added, updated, or retained.
