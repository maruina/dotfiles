---
name: repo-checkout
description: Resolve a GitHub repository reference to a local main checkout. Use for every ddoghq or ddoghq-sandbox GitHub file or directory link, even when a checkout exists; update main and read locally instead of using gh or web fetches. Also use when asked to check out a repo, clone a repo, or find where a repo lives locally, or when a GitHub repo URL has no local checkout. Locates or clones main checkouts and hands off branch work to feature-worktree.
---
# Repo Checkout
Resolve a repository reference such as `ORG/REPO` or a GitHub URL to a local main checkout, cloning it when no checkout exists.

Scope is main checkouts only. For existing worktrees, use the `resolve-worktree` skill instead.

## Datadog GitHub file and directory links
For `https://github.com/ORG/REPO/blob/REF/PATH` and `https://github.com/ORG/REPO/tree/REF/PATH`, apply this procedure only when `ORG` is exactly `ddoghq` or `ddoghq-sandbox`. It takes precedence over the general locate order below, even when the current directory is a checkout of that repository.

1. Check `~/dd/REPO`. Verify that `origin` points to exactly `ORG/REPO` before using or updating it. If the path exists but is not the matching main checkout, stop and ask; do not overwrite it or use a different repository with the same name.
2. If the path is missing, create `~/dd` and clone with `git clone --branch main git@github.com:ORG/REPO ~/dd/REPO`. Use the existing SSH agent; no `gh` call is needed.
3. Before each read request, confirm that the checkout is on `main` and that `git -C ~/dd/REPO status --porcelain` is empty. Run `git -C ~/dd/REPO pull --ff-only origin main`, then confirm that `HEAD` equals `refs/remotes/origin/main` so local-only commits are not presented as upstream content. If a check or update fails, report the blocker and ask; do not switch branches, stash, reset, rebase, discard changes, or silently read stale content.
4. For a `main` link, read the file from the updated checkout with the file tools. Honor line fragments such as `#L10-L20`. For an explicit non-`main` branch, tag, or commit, fetch the requested ref from the verified `origin` and read its content locally with `git show` (or list a directory with `git ls-tree`), without changing the main checkout. Do not substitute `main` for the linked revision. Resolve refs containing `/` against repository refs rather than assuming the first path segment is the complete ref; ask if the ref/path split is ambiguous.
5. Report the local path and revision used. Do not use `gh api`, the GitHub contents API, raw URLs, or web fetches to read the linked repository content. If local access fails, report the failure instead of changing access methods without approval.

PR and issue metadata still use `gh`. This procedure does not change file-reading behavior for `DataDog` or any other owner, or the general clone policy below.

## Inputs
Accept any of:
- bare repo name: `REPO`
- `ORG/REPO`
- HTTPS URL: `https://github.com/ORG/REPO` (with or without `.git`)
- SSH URL: `git@github.com:ORG/REPO.git`

Normalize to `ORG` and `REPO`. A bare name has no `ORG`; the locate procedure below reads candidate remotes to resolve the identity.

## Special case: maruina/dotfiles
`maruina/dotfiles` is the chezmoi source, checked out at `~/.local/share/chezmoi`. Resolve it there; do not clone it elsewhere. Check this mapping before the locate order.

## Locate an existing checkout
A directory that matches by name is only a candidate. The same directory name can hold a checkout of a different organization. Confirm every candidate before using it:

```bash
git -C <candidate> remote -v
```

A candidate is a match only when one of its remotes points at exactly `ORG/REPO`; `other-org/REPO` does not match, even though the repository name is the same. When a candidate is not confirmed, keep searching.

Check in order and stop at the first confirmed match:

1. Current repository: run `git remote -v` in the cwd. If a remote points at `ORG/REPO`, use the current repository.
2. `~/dd/REPO`: confirm its remote points at `ORG/REPO`.
3. `~/go/src/github.com/ORG/REPO`: confirm its remote points at `ORG/REPO`.
4. Bounded search across the known roots:
   ```bash
   find ~/dd ~/go/src ~/src -maxdepth 4 -type d -name REPO 2>/dev/null
   ```
   Confirm every result the same way.
5. If no candidate is confirmed, report that no checkout exists and clone it.

For a bare name, `ORG` is unknown, so a name match cannot confirm identity. Collect the candidates from steps 1–4, read each remote, and resolve by the repositories the remotes name:

- All candidates name the same `ORG/REPO`: use the first candidate in the order above.
- The candidates name different repositories: list each path with the `ORG/REPO` its remote names and ask which to use. Do not stop at the first name match.

Report the resolved path.

## Clone a missing repository
Clone over SSH with `git clone git@github.com:ORG/REPO <path>`.

The auto-clone boundary is exactly three orgs:

- `DataDog`, `ddoghq`, and `ddoghq-sandbox` clone into `~/dd/REPO` without asking. Create `~/dd` first when it is missing:
  ```bash
  mkdir -p ~/dd
  git clone git@github.com:ORG/REPO ~/dd/REPO
  ```
- Any other org: ask the user where to clone before running the clone. Do not guess a path.

## gh account routing
When the task calls `gh`, follow the account rule in `~/.pi/agent/AGENTS.md` (Tool Use). Use `matteo-ruina_ddog` only for `ddoghq/*` and `ddoghq-sandbox/*`; use `maruina` for everything else, including `DataDog/*`. The account affects `gh` API calls only; clones use the existing SSH agent. Never run `gh auth status --show-token`.

## Branch handoff
When a branch or PR is involved, use the `feature-worktree` skill instead of checking out the branch in the main clone. For normal feature branches, it uses Worktrunk and captures its JSON result. Worktrunk's configured root is `~/dd/.worktrees` for the work profile and `~/src/.worktrees` for the personal profile; the branch slug is lowercase with `/` replaced by `-`. `WORKTREES_ROOT` alone does not override the Worktrunk path.

To find an existing worktree for a branch, use the `resolve-worktree` skill.
