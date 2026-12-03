# Stage Runner PR base
## Goal
Allow Stage Runner to publish a verified feature head into an explicit parent branch in the same GitHub repository, even when the operator starts Pi from `main`.

## Slice 1: Select and retain the GitHub base
### Task 1: Resolve the base before confirmation
- [ ] Add `--base <branch>` to `stage-runner/index.ts` for new and `--continue` runs only. Keep absolute plan paths and model flags working.
- [ ] Make `_shared/publish.ts` validate the selected base against `origin` and use it for all PR lookups and writes. Keep the GitHub default branch protected. Recheck the target before writes and reject a PR with a different base without retargeting it.

### Task 2: Checkpoint and verify against the selected base
- [ ] In `stage-runner/engine.ts`, pin the selected tip and keep it in the existing SQLite fields. For explicit bases, verify the feature against the selected base, including its merge base with the candidate on `--continue`. Keep the default verification behavior when the option is omitted and retain the recorded baseline on resume. Neither `--continue` nor resume can rebase or force-push at startup.
- [ ] Update command help and `stage-runner/README.md`. Exercise default and stacked publication, resume, and rejection before any write with fake GitHub and a local Git remote. Run `npm run test:all` in `dot_pi/agent`. Do not apply or publish during implementation.
