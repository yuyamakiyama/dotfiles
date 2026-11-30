#!/usr/bin/env bash
list="${DOTFILES_BANNED_WORDS:-$HOME/.config/dotfiles-banned-words}"

banned_patterns() {
  [ -r "$list" ] || return 1
  grep -vE '^[[:space:]]*(#|$)' "$list"
}

check_banned() {
  local label="$1" patterns hits
  if ! patterns="$(banned_patterns)" || [ -z "$patterns" ]; then
    cat >/dev/null
    echo "banned-words: no list at $list, check skipped" >&2
    return 0
  fi
  hits="$(grep -inF -f <(printf '%s\n' "$patterns") || true)"
  [ -z "$hits" ] && return 0
  echo "banned-words: $label contains banned words:" >&2
  printf '%s\n' "$hits" | cut -c1-200 | head -20 >&2
  return 1
}
