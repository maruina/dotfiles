---
name: reviewable-pr-workflow
description: "Create and update GitHub PRs that are easy, fast, and confidence-building to review: coherent PR stories, GitHub stacked PRs, review-state-based history rewriting, evidence links, safe force-pushes, and clear explanations."
---
# Reviewable PR Workflow
Use when creating, updating, splitting, restacking, cleaning up, or reviewing a GitHub PR.

Goal: make the PR easy to review. When authoring the PR title or body, read `write` and apply its plain-language principles. The reviewer should understand the problem, behavior, design choices, scope, evidence, and tests without reading the implementation session.

## Core principle
Treat a PR as a review artifact. Because PRs are squash-merged, branch commits should tell the best review story, not preserve every intermediate mistake.

## Rewrite policy
The boundary is **human review state**, not whether the PR is open.

Before human review starts:
- Rewrite freely to improve reviewability: rebase, squash, fixup, split, reorder, drop accidental files, and restack.
- Push rewritten branches with `git push --force-with-lease`.
- Refresh PR-body code references against the final pushed branch.

After human review starts:
- Preserve branch history by default.
- Address feedback with new commits and normal pushes.
- Merge upstream instead of rebasing unless the user explicitly asks to rewrite.

Human review means a review, PR comment, or diff comment from a human other than the PR author. Author comments, bots, Codex, and agents do not count. If uncertain, assume review started.

If the user explicitly asks to rewrite after review, state that commit SHAs and GitHub review affordances may be disrupted, then use `--force-with-lease` and update the PR body.

Explicit rewrite intent includes: “remove from history,” “drop from branch,” “clean up commits,” “squash,” “fixup,” “reorder,” “split,” “force-push,” and “reset for review.”

## PR shape
A reviewable PR has:
- one clear purpose,
- a title that says what changed,
- an explanation of the problem and what changes,
- motivation, design choices, and scope boundaries,
- a clear account of how the change works, with examples when useful,
- independently understandable commits,
- tests or validation notes,
- evidence links when external proof helps,
- no accidental files, temporary scripts, noisy fixups, or confusing commit order before review.

### Stack-split check
Evaluate the change against these signals before opening a PR:

- Strong signals: 2+ distinct subsystems that could ship independently; more than ~400 net lines of non-generated, non-test code; more than ~15 non-generated files.
- Soft signals: explaining the change would need more than five topics; commits fall into independent groups; the branch mixes refactor, feature, and behavior change.

Split into a stack when any strong signal or two or more soft signals trip. Propose the stack as one row per branch in dependency order, and ask before restructuring.

## Commit story
Good review commits are independently understandable, ordered for reading, scoped to one topic, and named clearly.

Before review, fold typo, lint, test, accidental churn, and self-review fixes into the commit where they belong. After review, use new commits for feedback.

Useful commands:
```fish
git log --reverse --format="%H %s" origin/<base>..HEAD
git diff --stat origin/<base>..HEAD
git diff --name-status origin/<base>..HEAD
git commit --fixup <sha>
git rebase -i --autosquash origin/<base>
git push --force-with-lease
```

Never use plain `git push --force`.

## Stacked PRs
Use Matteo's branch names:
- `maruina/<jira-ticket>` when a Jira ticket exists,
- `maruina/<branch-name>` otherwise.

Use GitHub's native stack support for stacked PRs. Load `github-stacks` for its creation and management commands:
```bash
gh stack init maruina/<first-step>
gh stack add maruina/<next-step>
gh stack status
gh stack submit
```

GitHub shows stack navigation and PR status in the UI. Do not maintain a duplicate manual stack map in each PR body. When rewriting a stacked branch, inspect the full stack and update affected descendants. Do not rewrite only a parent and leave descendants based on old commits. If rewriting a reviewed parent would force rewriting a reviewed descendant, stop and ask unless the user explicitly requested a stack rewrite.

## Shared PR drafting
Read `references/pr-drafting.md` for the full shared PR drafting policy, pre-description check, PR body template, and reader/visual assessment rules. Both manual `/pr-create`/`/pr-update` and `stage-runner` read `references/pr-drafting.md` as the single source of truth.

## Reporting
When creating or updating a PR, report:
- PR URL,
- whether human review started,
- whether history was rewritten or preserved,
- whether `--force-with-lease` was used,
- whether stack descendants were restacked or pushed,
- title/body changes,
- tests or validation run,
- evidence added or intentionally omitted,
- assumptions and tradeoffs.
