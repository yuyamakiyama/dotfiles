# dotfiles

Managed with [chezmoi](https://www.chezmoi.io/).

## Managed Configs

| App                | File                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Ghostty            | `~/.config/ghostty/config`                                                                                                |
| Karabiner-Elements | `~/.config/karabiner/karabiner.json`                                                                                      |
| Raycast            | `~/.config/raycast/extensions.txt`                                                                                        |
| ccstatusline       | `~/.config/ccstatusline/settings.json`                                                                                    |
| Cursor             | `~/.config/cursor/settings.json`                                                                                          |
| Claude Code        | `~/.claude/settings.base.json`, `~/.claude/CLAUDE.md`, `~/.claude/DELEGATION.md`, `~/.claude/hooks/`, `~/.claude/skills/` |
| Codex              | `~/.codex/config.toml`, `~/.codex/AGENTS.md`, `~/.codex/DELEGATION.md`, `~/.codex/hooks/`, `~/.codex/skills/`             |
| Neovim             | `~/.config/nvim/`                                                                                                         |
| duti               | `~/.config/duti/duti`, `~/duti.sh`                                                                                        |
| cmux               | `~/.config/cmux/cmux.json`                                                                                                |
| macOS KeyBindings  | `~/Library/KeyBindings/DefaultKeyBinding.dict`                                                                            |
| zsh                | `~/.zshrc`, `~/.zsh/`                                                                                                     |
| Orca               | `~/.orca/keybindings.json`, `~/.config/orca/settings.json` (curated app settings)                                         |

## Agent Configs

Claude Code and Codex keep tool-specific entry points separate:

- Claude Code: `~/.claude/CLAUDE.md`, `~/.claude/settings.base.json`
- Codex: `~/.codex/AGENTS.md`, `~/.codex/config.toml`

Codex renders its global instructions from the Claude instructions with Codex-specific tool guidance. Edit both delegation guides in [the shared chezmoi template](.chezmoitemplates/delegation.md.tmpl), which renders tool and model guidance for each agent. Personal skills link to their Claude copies. Codex reuses the Claude command hooks and translates Codex patch events for formatting and comment checks.

The Codex config modifier merges the managed settings with local project trust, hook trust, and TUI state. Grafana entries use the local Claude launcher when installed.

The Codex terminal footer uses the local Python 3 provider at `~/.codex/statusline.py` to display the working directory, Git changes, and Codex session usage. Restart Codex after applying changes to the provider.

Machine-specific trusted project paths are not in the repo either — they render from `codexTrustedProjects` in `~/.config/chezmoi/chezmoi.toml`:

```toml
[data]
    codexTrustedProjects = ["/path/to/repo"]
```

## Claude Code Settings

`~/.claude/settings.json` is not managed directly. `dot_claude/settings.base.json` is merged into it by `run_onchange_after_claude-settings-merge.sh.tmpl` whenever the base changes:

```
settings.base.json ──► merge script (jq: live * base) ──► ~/.claude/settings.json
  (chezmoi source)       base wins on conflict             (live; Claude Code and Orca also write here)
```

| Want to...                     | Do this                                                                             |
| ------------------------------ | ----------------------------------------------------------------------------------- |
| Enable/disable a plugin        | Edit `enabledPlugins` in `settings.base.json`, then `chezmoi apply`                 |
| Remove a plugin or setting key | Delete it from `settings.base.json` **and** from the live `~/.claude/settings.json` |
| Change a value only in live    | Don't — the next base change reverts it                                             |

Gotcha: the merge never deletes keys from live (only adds and overwrites with base values), so removing a key from the base alone leaves it in the live file. Editing live alone gets reverted on the next base change.

Enabled plugins: `typescript-lsp`, `clangd-lsp`, `frontend-design`, `skill-creator`, `codex`, `i-have-adhd`, `superpowers` (official plugin from the `superpowers-marketplace` marketplace).

## Orca

Orca keeps its settings in the `settings` document of `~/Library/Application Support/orca/profiles/local-default/profile-state.db` (SQLite), alongside volatile app state (repos, worktrees, sessions) that must never be put under chezmoi management. Instead:

- `~/.config/orca/settings.json` is a curated, hand-refreshed copy of the settings, minus machine-specific values, secrets, app-owned migration flags, and UI state. It's a normal chezmoi target — edit it (or re-export, below) and `chezmoi add` it like any other file.
- A `run_after_` script (`run_after_orca-apply-settings.sh`) shallow-merges that curated file's keys into the live `settings` document on every `chezmoi apply`, leaving every other key and all other documents untouched. It writes the way Orca does (bumps the profile revision, updates the row's content hash) in a single transaction, after backing up the DB to `profile-state.db.chezmoi-backup`. It's a no-op when nothing differs, and refuses to write (with a warning) while Orca is open — quit Orca and re-run `chezmoi apply` for settings changes to take effect.

**Refreshing the curated file** after changing settings in the Orca UI — `orca-sync-settings` (defined in `dot_zsh/configs/orca.zsh`) re-exports, reports what changed, and stages it:

```sh
orca-sync-settings
```

It prints an added/removed/changed key summary, then `chezmoi add`s the result, so autoCommit/autoPush commits and pushes. By hand:

```sh
LIVE="$HOME/Library/Application Support/orca/profiles/local-default/profile-state.db"
sqlite3 -readonly "$LIVE" "SELECT payload FROM profile_state_documents WHERE domain = 'settings'" | jq -f ~/.local/share/chezmoi/.orca-settings-exclude.jq > ~/.config/orca/settings.json
chezmoi add ~/.config/orca/settings.json
```

Neither path sorts the output — the committed file keeps Orca's own key order, and sorting would rewrite all 159 keys on the next export.

The exclusion list lives in `.orca-settings-exclude.jq` at the source repo root (a dot-prefixed file, so chezmoi never treats it as a target). It drops an explicit denylist of machine-specific and secret keys, anything matching `(Defaulted|Migrated)`, and anything with a credential-shaped name (`token`, `secret`, `cookie`, `credential`, `password`, `apikey`) — so a secret key added by a future Orca release is excluded by default rather than synced until someone notices.

## Symlinks

| Source                           | Target                                                    |
| -------------------------------- | --------------------------------------------------------- |
| `~/.config/cursor/settings.json` | `~/Library/Application Support/Cursor/User/settings.json` |

Symlinks are created automatically by `run_once_setup-symlinks.sh` during `chezmoi apply`.

## Setup

```sh
chezmoi init https://github.com/yuyamakiyama/dotfiles.git
chezmoi apply
```
