# Stage Runner PR base
## Goal
Allow Stage Runner to publish a verified feature head into an explicit parent branch in the same GitHub repository, even when the operator starts Pi from `main`.

## Slice 1: Select and retain the GitHub base
### Task 1: Resolve the base before confirmation
- [ ] Add `--base <branch>` to `stage-runner/index.ts` for new and `--continue` runs only. Resolve `origin` and the feature branch from the worktree that contains the plan, including when an absolute plan path is passed from `main`. Keep model flags working.
- [ ] Make `_shared/publish.ts` resolve the selected branch from the verified `origin`. Reject a branch missing on `origin`, a base equal to the feature branch, or an existing PR with a different base. Keep the default branch ineligible as a publication head, but allow it as a PR base. Show the selected base in the interactive confirmation, check the target again before writes, and preserve exact-SHA publication. Do not retarget a PR.

### Task 2: Checkpoint and verify against the selected base
- [ ] In `stage-runner/engine.ts`, record the selected branch as `baseBranch` and its tip as `pinnedBase`. For a new run with `--base`, rebase only onto that tip if necessary. Calculate `baseSha` separately: use the merge base of the pinned tip and candidate for `--continue`, or the selected tip after a startup rebase with `--base`. Keep the default verification behavior when the option is omitted. Resume must use the recorded `baseBranch` and `baseSha`, including for older checkpoints with a null `pinnedBase`. Neither `--continue` nor resume can rebase or force-push at startup. Preserve independent verifier selection.
- [ ] Update command help and `stage-runner/README.md`. Exercise default and stacked publication, resume, and rejection before any write with fake GitHub and a local Git remote. Run `npm run test:all` in `dot_pi/agent`. Do not apply or publish during implementation.
