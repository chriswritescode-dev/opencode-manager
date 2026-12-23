#!/bin/bash

parse_bun_version_output() {
  printf '%s\n' "$1" | grep -oE '[0-9]+\.[0-9]+\.[0-9]+[^[:space:]]*' | head -1 || true
}

is_supported_bun_version() {
  local version="$1"
  local floor="${BUN_SUPPORTED_FLOOR:-}"
  printf '%s\n' "$floor" | grep -qE '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' || return 1
  printf '%s\n' "$version" | grep -qE '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$' || return 1
  local without_build="${version%%+*}"
  local core="${without_build%%-*}"
  printf '%s\n%s\n' "$floor" "$core" | sort -V -C || return 1
  if [ "$without_build" != "$core" ] && [ "$core" = "$floor" ]; then
    return 1
  fi
  return 0
}
