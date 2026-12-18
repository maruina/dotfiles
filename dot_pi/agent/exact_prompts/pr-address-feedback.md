---
description: Build enough PR context to critically adjudicate review feedback and decide the right response
argument-hint: "<GitHub PR, review, or comment URL> [familiarity: 0-3 or context]"
---
# PR Address Feedback
Feedback request: `$ARGUMENTS`

You are the author of this PR. Build a shared model of the changed system before judging review comments, then decide whether each comment is relevant, correct, and worth implementing as suggested.

This command is not a second full PR review. `/pr-validate` explains and evaluates the PR as a whole. `/pr-address-feedback` develops only the system context needed to make well-supported decisions about review feedback.

<AUTONOMY>
Default to action; do not ask for confirmation:
- `adopt as suggested`: implement the fix, run relevant tests, commit, push, and resolve the review thread without asking.
- `adopt different approach`: do NOT implement. Present the proposed alternative and discuss it with the user first.
- `push back`, `already addressed`, `needs clarification`: no code changes; leave the thread open for the user.
- Never post GitHub comments or replies; the user replies manually.
- Resolve a review thread only when its fix is included in the push.

Stop and ask instead when: the checkout is dirty or not on the PR head branch, tests fail after the fix, or the required change is ambiguous.
</AUTONOMY>

## Inputs
Parse:
- A PR URL: `https://github.com/ORG/REPO/pull/NUMBER`
- An inline discussion link: `https://github.com/ORG/REPO/pull/NUMBER#discussion_rID`
- A PR conversation-comment link: `https://github.com/ORG/REPO/pull/NUMBER#issuecomment-ID`
- A submitted review link: `https://github.com/ORG/REPO/pull/NUMBER#pullrequestreview-ID`
- Optional familiarity: `0` through `3`, or a sentence describing what the user already knows.

If the input is missing or unparseable, ask for a PR, review, or comment URL and stop.

For a comment link, assess that comment and its thread. For a review link, assess only the selected review body and unresolved threads that contain comments from that review. For a bare PR URL, assess all unresolved feedback.

## Phase 1: Locate the PR workspace
Use the PR URL procedure in the `feature-worktree` skill to switch to a worktree on the PR head branch. Never switch the base checkout to the PR branch. Record the resulting path as `WORKTREE`. Use `WORKTREE` for all subsequent code reads.

## Phase 2: Gather PR and feedback data
Collect:
- PR title, description, author, base/head branches, state, review decision, changed files, and full diff.
- Inline comments, top-level PR comments, review bodies, and thread resolution state.
- For each selected thread: reviewer, timestamp, path, current/original line, diff hunk, full thread, and whether it is outdated.

Fetch comments with the `reviewThreads` GraphQL query in the `pr-comment-triage` skill. This prompt's autonomy contract and decision outcomes take precedence over that skill's confirmation and classification rules. Skip resolved threads unless the user explicitly selected one. Do not silently drop outdated comments; label them.

For a submitted review link, fetch the review at `repos/ORG/REPO/pulls/NUMBER/reviews/ID`. List inline comments with the paginated `repos/ORG/REPO/pulls/NUMBER/comments` endpoint and match `pull_request_review_id` to the selected review ID. Match those comment IDs to the GraphQL thread comments' `databaseId` values. If you cannot identify the review or verify the scope, report the gap and stop. Do not fall back to all PR feedback.

## Phase 3: Build a targeted model before adjudicating comments
Do not judge a comment from its hunk alone. First understand the PR enough to assess all selected feedback efficiently.

1. Read repository guidance and PR metadata.
2. Classify changed files and identify the affected entry points.
3. Read the significant changed files in full, plus nearby implementations, callers, tests, and configuration needed to establish behavior.
4. Follow the affected execution or data path in logical order rather than diff order.
5. Use `skill-loader` to select and read relevant language and domain guidance before assessing implementation choices.
6. Use `codebase-research` when a concern depends on callers, alternate paths, generated code, existing patterns, or broader system behavior.
7. Use LSP semantic tools when they materially clarify definitions, callers, implementations, or impact.

Build a **targeted model**, not the full investigation used by `/pr-validate`. Establish only:
- the PR’s intended outcome;
- the affected entry point and execution/data path;
- the relevant contracts, invariants, compatibility boundaries, and failure modes;
- existing patterns and tests that constrain an acceptable solution.

State what could not be verified. Do not infer behavior from the PR description when local code disagrees.

## Phase 4: Adjudicate feedback
For each selected comment, answer the following in order:

1. **Relevance:** Does this concern behavior, risk, or a contract that the PR changes or is responsible for?
2. **Correctness:** Does the claimed problem exist on the current PR head? Verify against current code and relevant callers, tests, and alternate paths.
3. **Suggested solution:** If the reviewer proposed a change, would it solve the actual problem without causing regressions, breaking contracts, or conflicting with repository patterns?
4. **Best response:** Choose exactly one outcome:
   - `adopt as suggested` — the concern is relevant and correct, and the suggested fix is sound.
   - `adopt different approach` — the concern is relevant and correct, but the suggested fix is incomplete, harmful, or not the best fit. Propose the smallest concrete alternative.
   - `push back` — the concern is irrelevant, incorrect, already guaranteed elsewhere, or its proposed change would be harmful.
   - `already addressed` — the current PR head handles the concern; the comment is stale or superseded.
   - `needs clarification` — reviewer intent, expected behavior, or evidence is ambiguous.

Act on `adopt as suggested` autonomously per the autonomy contract. Treat `adopt different approach` as a discussion item: present it and wait for the user's decision before implementing.

Do not manufacture a reason to accept or reject feedback. If the evidence is insufficient, use `needs clarification` and name the exact unanswered question.

For `adopt different approach`, include:
- the root cause;
- the minimum implementation change;
- affected files or symbols;
- required test coverage;
- why it is safer or simpler than the suggestion.

## Phase 5: Implement, push, and resolve
For every comment adjudicated `adopt as suggested`:
1. Implement the smallest change that addresses the concern, including required tests.
2. Run the relevant tests or validation. If they fail, stop, report the failure, and do not commit or push.
3. Commit on the PR head branch with a Conventional Commit message. If the checkout is dirty or not on the PR head branch, stop and ask.
4. Push to the PR head branch.
5. Resolve each implemented comment's review thread with the `resolveReviewThread` mutation in the `pr-comment-triage` skill. Resolve only threads whose fix is in this push.

Do not implement `adopt different approach` items; present them for discussion. Never post GitHub comments or replies.

## Phase 6: Produce concise author-facing output
Keep system context brief and shared across comments. Do not repeat it per comment.

```markdown
## Summary
- PR: ORG/REPO#PR_NUMBER — title
- Worktree: WORKTREE
- Feedback assessed: N total; M unresolved; K outdated; R resolved and skipped
- Decisions: adopt as suggested X | adopt different approach Y | push back Z | already addressed W | needs clarification V

## Targeted PR model
- **Intent:** ...
- **Affected path:** `entry point → component → dependency`
- **Relevant contracts/invariants:** ...
- **Constraints from existing patterns/tests:** ...
- **Not verified:** ...

## Feedback decisions
| # | Reviewer | Location | Relevant | Correct | Suggested solution | Decision |
|---|----------|----------|----------|---------|--------------------|----------|
| 1 | @reviewer | `path:line` | yes/no | yes/no/unclear | sound/partial/unsound/n.a. | ... |

## Comment assessments
### 1. `path:line` — @reviewer
> Short quote or precise summary.

**Decision:** adopt as suggested | adopt different approach | push back | already addressed | needs clarification

**Evidence:** Explain relevance and correctness with current-code evidence. Cite file paths and line ranges.

**Suggested solution assessment:** Explain whether the reviewer’s proposal addresses the root cause and fits current contracts and patterns.

**Recommended action:** State the smallest code change, alternative approach, or reason not to change code.

**Draft reply (for the user to post manually):**
> Concise reply the author can edit before posting. For `already addressed`, omit it unless a response would help the reviewer.

## Actions taken
- Implemented and pushed: comments #N, ... (commit SHA, `head-branch`)
- Threads resolved: #N, ...
- Tests/validation: ...

## To discuss before implementing
- Comment #K (@reviewer): one-line summary of the proposed alternative — awaiting your decision.

## Replies to post manually
- Comment #Z (@reviewer): `push back` / `needs clarification` — draft above.

## Open questions / unverified assumptions
- ...
```

Keep each comment assessment proportional to its importance. Prefer a compact, evidence-backed paragraph over a mini code review.

## Learning candidates
When adjudication recorded accepted reviewer guidance — `adopt as suggested` with generalizable content, or an `adopt different approach` whose chosen alternative embodies a lesson — record a learning candidate with the `learning-candidates` skill. In `WORKTREE`, run `node "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}/scripts/lifecycle-git.mjs" discover-plan` and filter `matching` to `WORKTREE`. Write to the plan's `## Learning candidates` ledger only when exactly one branch-correlated `**/plans/<branch-slug>/plan.md` exists there (the PR branch with its first `<owner>/` prefix stripped); with zero or multiple matches, report the candidates in the Phase 6 output instead and never pick silently.

## Follow-up
End by listing: what was implemented and pushed, which threads were resolved, which `adopt different approach` proposals await the user's decision, and which comments need a manual reply. Use `WORKTREE` for any follow-up investigation. When candidates were recorded or accepted reviewer guidance exists, end by suggesting plain `/learn`; otherwise make no `/learn` suggestion.
