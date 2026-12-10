#!/usr/bin/env bash
# Install one project's Caddy file into the shared edge proxy, then hot-reload.
#
# Usage:
#   apply-caddy-file.sh <sites|routes> <source-file> <target-name>
#
# Example (from a project deploy):
#   /opt/edge/bin/apply-caddy-file.sh sites deploy/caddy/hoopslive.caddy hoopslive.caddy
#
# Guarantees:
#   - The full edge config is validated with the candidate file in place.
#   - If validation or reload fails, the previous file is restored and Caddy
#     keeps serving its current in-memory config. Other sites are untouched.
#   - The Caddy container is never recreated or restarted.
#   - Concurrent deploys are serialized with a lock.

set -euo pipefail

EDGE_DIR="${EDGE_DIR:-/opt/edge}"
EDGE_CONTAINER="${EDGE_CONTAINER:-edge-caddy}"
CADDY_CONFIG="/etc/caddy/Caddyfile"

log() {
  printf '[%s] [edge] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"
}

fail() {
  log "ERROR: $*" >&2
  exit 1
}

main() {
  if [ "$#" -ne 3 ]; then
    fail "usage: $0 <sites|routes> <source-file> <target-name>"
  fi

  local kind="$1" source_file="$2" target_name="$3"

  case "$kind" in
    sites | routes) ;;
    *) fail "kind must be 'sites' or 'routes', got '$kind'" ;;
  esac
  case "$target_name" in
    */* | .* | "") fail "invalid target name '$target_name'" ;;
    *.caddy) ;;
    *) fail "target name must end with .caddy" ;;
  esac
  [ -s "$source_file" ] || fail "source file '$source_file' is missing or empty"

  local target_dir="$EDGE_DIR/$kind"
  local target="$target_dir/$target_name"
  local backup="$target_dir/.$target_name.previous"
  local staged="$target_dir/.$target_name.incoming"

  exec 9>"$EDGE_DIR/.apply.lock"
  flock -w 120 9 || fail "could not acquire edge lock"

  docker inspect -f '{{.State.Running}}' "$EDGE_CONTAINER" 2>/dev/null | grep -q true \
    || fail "container $EDGE_CONTAINER is not running"

  if [ -f "$target" ] && cmp -s "$source_file" "$target"; then
    log "$kind/$target_name unchanged, nothing to do"
    return 0
  fi

  local had_previous=false
  if [ -f "$target" ]; then
    cp -p "$target" "$backup"
    had_previous=true
  fi

  install -m 0644 "$source_file" "$staged"
  mv -f "$staged" "$target"

  restore() {
    if [ "$had_previous" = true ]; then
      mv -f "$backup" "$target"
    else
      rm -f "$target"
    fi
    log "restored previous $kind/$target_name; edge config unchanged"
  }

  if ! docker exec "$EDGE_CONTAINER" caddy validate --config "$CADDY_CONFIG" --adapter caddyfile; then
    restore
    fail "validation failed for $kind/$target_name"
  fi

  if ! docker exec "$EDGE_CONTAINER" caddy reload --config "$CADDY_CONFIG" --adapter caddyfile; then
    restore
    docker exec "$EDGE_CONTAINER" caddy reload --config "$CADDY_CONFIG" --adapter caddyfile || true
    fail "reload failed for $kind/$target_name"
  fi

  rm -f "$backup"
  log "applied $kind/$target_name"
}

main "$@"
