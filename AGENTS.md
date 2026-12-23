# Dotfiles (chezmoi)
This is the chezmoi source repository. Edit files here, never rendered targets under `$HOME`.

## Critical Rules
- **Secrets via 1Password only**: use `onepasswordRead "op://vault/item/field"`. Never hardcode secrets.
- **Templates** (`.tmpl`): use Go `text/template` syntax. Key variables: `.profile` (`work` or `personal`), `.email`, `.signingKey`, and `.chezmoi.os`.
- **Profile conditions**: use `{{- if eq .profile "work" -}}` for work-only configuration such as Datadog development tools, global Git hooks, pyenv, and rbenv. Use `personal` for personal signing keys and API configuration.

## File Naming
Chezmoi prefixes map source names to targets:
- `dot_` → `.`
- `private_` → `0600`
- `exact_` → remove target files absent from the source
- `run_onchange_` → run the script when its content changes

## Shell
Use Fish for interactive shell configuration and functions. Preserve the existing shell for chezmoi run scripts.
- Main config: `dot_config/private_fish/private_config.fish.tmpl`
- Auto-loaded config: `dot_config/private_fish/conf.d/`
- Functions: `dot_config/private_fish/exact_functions/` (`exact_` removes stale functions)

## Packages
Declare Homebrew packages in `run_onchange_brew-install.sh.tmpl`. Do not install packages directly with `brew install`.

## CLI Usage
- **Add or update a file**: `chezmoi add <target-path>` reads from `$HOME` and writes to the source with the correct prefixes. Never copy it manually.
- **Change attributes**: `chezmoi chattr +private <target-path>` marks a file as `0600`; `chezmoi chattr +exact <target-dir>` marks a directory as exact.
- **Re-sync managed files**: `chezmoi re-add`.
- **Working from a feature worktree**: pass `--source "$PWD"` to every `chezmoi` command. The default source is `~/.local/share/chezmoi` (normally on `main`), so without it `chezmoi` reads the wrong tree and ignores the worktree edits.
- **Directory targets can hide drift**: `chezmoi diff <target-dir>` and `chezmoi verify <target-dir>` may return empty output even when files under that directory differ from the source. Run them against the explicit target file path (or `chezmoi apply` the changed path and compare the target with `diff`) before trusting a clean result.

## Pi Agent Development
- `dot_pi/agent/exact_prompts/*.md` defines global slash commands. The filename defines the command; keep lifecycle behavior in these prompts rather than duplicating it in guidance.
- `dot_pi/agent/exact_extensions/*.ts` and `exact_extensions/<name>/index.ts` are auto-discovered extension entrypoints, which must export a default factory. Use a directory with `index.ts` for every multi-file extension; keep only tiny single-file extensions flat, and put cross-extension helpers under `_shared/`.
- The work-profile `models.json.tmpl` header `x-dd-tag-client_session_id: $PI_CLIENT_SESSION_ID` requires `exact_extensions/pi-client-session-id/`; without it, every Gateway request fails, including `pi --no-extensions` unless the extension is loaded explicitly with `-e`.
- Lifecycle templates own policy. When changing lifecycle contracts, update `dot_pi/agent/exact_scripts/lifecycle-prompts.test.mjs` and run the `stage-runner` integration suite. Do not parse prose markers as lifecycle control. See `dot_pi/agent/exact_extensions/stage-runner/README.md` for architecture, single-writer SQLite state (`~/.pi/agent/stage-runner.db`), stdout `submit_stage_handoff`, `/stage-runner-resume <run-id>`, `/stage-runner-inspect [run-id]`, verified publication, work-only ARP review, and recovery.
- Use the read-only `stage_runner_inspect` tool to diagnose a running or stopped run. It reports the saved checkpoint, live worktree HEAD, and live attempt progress: wall time, turn count, and SQLite `attempts.last_activity`. Use `/stage-runner-inspect` for the full attempt history.
- The work profile temporarily loads `dd-ai-gateway` from `~/dd/.worktrees/datadog-pi-packages/maruina-fix-google-frontier-routing` to test upstream PR 620 in interactive Pi sessions. Keep that worktree until the upstream fix merges, then restore the package path to the main checkout. Lifecycle children still use their existing main-checkout extension path. The work profile does not install `cost-router/auto`. `dot_pi/agent/modify_models.json.tmpl` removes duplicate generated OpenAI, Anthropic, and Google providers while preserving other `ai-gw-*` providers, including `ai-gw-logical` for the internal-gateway GLM/DeepSeek/Kimi aliases. `modify_private_settings.json.tmpl` migrates a saved `ai-gw-openai` default to the stock `openai` provider. The Pi `refresh-models` extension is not installed; a standalone refresh can recreate the duplicate providers.
- The work-profile settings set `compaction.modelOverrides["anthropic/claude-opus-5-6"].reserveTokens` to `600000`, so auto-compaction triggers above 400,000 context tokens for that 1M-window model. Other model overrides, global compaction settings, and the personal profile are preserved.
- Both profiles load `pi-minimalist` for compact tool and thinking rows. Use `/minimalist` to change the display or select the `off` preset to turn off compact rows.
- Runtime dependencies belong under `~/.pi/agent/node_modules`. Dependencies under `dot_pi/agent/node_modules` are disposable and excluded from Git and chezmoi rendering.
- Test tiers under `dot_pi/agent/` (via `exact_scripts/test-runner.mjs`):
  - `npm test`: fast unit, script, prompt, and skill checks; use during development and for routine changes.
  - `npm run typecheck`: TypeScript type check (`tsc -p tsconfig.json`); run after TypeScript edits.
  - `npm run test:integration`: slow subprocess tests (`stage-runner/engine.test.ts`, `arp-review/runner.test.ts`, `plan-review/runner.test.ts`, `plan-review/index.test.ts`, and `worktrunk/activity.test.ts`); run when touching those extensions or lifecycle contracts, and before final `/verify`.
  - `npm run test:all`: runs `npm test`, `test:integration`, `typecheck`, and `test:smoke`; run before `/verify` and PR closeout.
- Before `/verify` for changes under `dot_pi/agent/`, run `npm ci --ignore-scripts` in that directory. Keep dependencies until `npm test` and `npm run test:all` complete, then remove them.

## Completion Workflow
After making and verifying a requested chezmoi source change, apply it to the target and land it through a pull request to `main` by default. Do not push directly to `main`.

Default sequence:
1. Run `chezmoi diff` for the relevant target or full source.
2. Run `chezmoi apply` for the changed target.
3. Commit the source changes with a Conventional Commit message.
4. Push the feature branch.
5. Open a PR to `main`, or update the existing PR for the branch.
6. Squash-merge the PR after required checks pass and required reviews approve it. Do not bypass branch protections. If GitHub blocks the merge, report the blocker and leave the PR open.

Do not apply, commit, push, open a PR, or merge when:
- the user asks for a preview only;
- the change is incomplete or unverified;
- unrelated local changes exist;
- applying would affect broad or unreviewed targets; or
- the branch or repository state makes the operation unsafe.

If uncertain, stop and ask.

## Pi MCP
- Pi connects to MCP servers natively from `~/.pi/agent/mcp.json`. Tool names follow `mcp__<server>__<tool>`; all managed servers use `deferred` exposure, so load tools with `tool_search` before calling them.
- `run_onchange_after_pi-mcp-servers.sh.tmpl` registers servers through `pi mcp add`/`pi mcp remove`, profile-gated. Do not hand-edit these entries; `/mcp` exposure or enabled toggles are reverted when the script reruns.
- Datadog access uses `@datadog/pi-plugin`, declared in both profile package lists by `dot_pi/agent/modify_private_settings.json.tmpl`. Use `/datadog` to connect an organization. The `datadog` tool queries the selected organization, `ddconfig` checks or switches among saved connections, and `ddtoolsets` manages toolsets. Before a query, use `ddconfig` with `action: "check"` to confirm the organization. The agent can switch only among saved organizations; sign-in and adding connections are user-controlled through `/datadog`. Use separate Pi sessions when results from different organizations must not share conversation context. Plugin connections share `~/.pi/agent/datadog/` across profiles, so configure personal credentials only on the personal machine.
- Both profiles register `superlogical` for Rex community feedback, changelog, and documentation.
- `slack` uses a stdio proxy that reads the macOS keychain. The personal profile uses `ha-mcp`; its connect URL resolves from 1Password at apply time, so `mcp.json` is mode 0600. Home Assistant capability is personal-profile-only.
- Validate native MCP servers with `pi mcp list`. The personal profile registers the `trajectory` server through the same script with `trajectory mcp --read-only`, so it exposes `trajectory_schema`, `trajectory_query`, `trajectory_search`, and `get_session_trajectory` but not runtime management; call `trajectory_schema` before `trajectory_query`. The Pi extension registers only `trajectory_status` and `trajectory_incognito` and does not serve past-session tools. If the Trajectory managed installer re-adds its own entry, this script replaces it on the next apply. The extension directory `.pi/agent/extensions/trajectory` is installer-owned: `.chezmoiignore` lists it, so applies never delete it and session capture keeps working.
