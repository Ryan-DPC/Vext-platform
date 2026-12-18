#!/usr/bin/env bash
# Convert the shared standalone MongoDB container into a single-node replica set,
# so that multi-document transactions are real instead of silently skipped.
#
# Usage (on the VPS, as root):
#   infra/mongo/enable-replica-set.sh                 # dry run: detect and print the plan
#   infra/mongo/enable-replica-set.sh --apply         # back up, recreate, initiate
#
# Options:
#   --container <name>   MongoDB container (default: the only mongo container on db-network)
#   --set <name>         Replica set name (default: rs0)
#   --network <name>     Network used for auto-detection (default: db-network)
#   --backup-dir <dir>   Where the pre-change dump is written (default: /var/backups/mongo)
#   --state-dir <dir>    Where the keyfile and compose override live (default: /opt/mongo-rs)
#
# Guarantees:
#   - Nothing changes without --apply.
#   - A full mongodump is taken before the container is touched; any failure aborts.
#   - Data volumes, networks, environment and restart policy are preserved.
#   - Idempotent: a container that already belongs to a replica set is left alone.
#   - Clients keep their current connection string: they discover the replica set
#     from the server, as long as they reach MongoDB through the Docker network.

set -euo pipefail

CONTAINER=""
SET_NAME="rs0"
NETWORK="db-network"
BACKUP_DIR="/var/backups/mongo"
STATE_DIR="/opt/mongo-rs"
APPLY=false
KEYFILE_IN_CONTAINER="/etc/mongo-rs/keyfile"
MONGO_UID=999

log() { printf '[%s] [mongo-rs] %s\n' "$(date -u +'%Y-%m-%dT%H:%M:%SZ')" "$*"; }
fail() { log "ERROR: $*" >&2; exit 1; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --apply) APPLY=true; shift ;;
    --container) CONTAINER="$2"; shift 2 ;;
    --set) SET_NAME="$2"; shift 2 ;;
    --network) NETWORK="$2"; shift 2 ;;
    --backup-dir) BACKUP_DIR="$2"; shift 2 ;;
    --state-dir) STATE_DIR="$2"; shift 2 ;;
    -h|--help) sed -n '2,24p' "$0"; exit 0 ;;
    *) fail "Unknown option: $1" ;;
  esac
done

command -v docker >/dev/null || fail "docker is required"

detect_container() {
  local candidates
  candidates=$(docker ps --filter "network=${NETWORK}" --format '{{.Names}} {{.Image}}' | awk '$2 ~ /(^|\/)mongo(:|$)/ {print $1}')
  [[ -n "$candidates" ]] || fail "No running mongo container on network '${NETWORK}'. Use --container."
  [[ $(wc -l <<<"$candidates") -eq 1 ]] || fail "Several mongo containers on '${NETWORK}': $(tr '\n' ' ' <<<"$candidates"). Use --container."
  echo "$candidates"
}

inspect() { docker inspect -f "$1" "$CONTAINER"; }

# Runs mongosh inside the container, authenticated as the init root user when one exists.
mongo_eval() {
  docker exec -i "$CONTAINER" sh -c '
    PW="${MONGO_INITDB_ROOT_PASSWORD:-}"
    if [ -z "$PW" ] && [ -n "${MONGO_INITDB_ROOT_PASSWORD_FILE:-}" ]; then PW="$(cat "$MONGO_INITDB_ROOT_PASSWORD_FILE")"; fi
    if [ -n "${MONGO_INITDB_ROOT_USERNAME:-}" ]; then
      exec mongosh --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$PW" --authenticationDatabase admin --eval "$1"
    fi
    exec mongosh --quiet --eval "$1"
  ' sh "$1"
}

wait_for() {
  local description="$1" script="$2" expected="$3" attempt
  for attempt in $(seq 1 60); do
    if [[ "$(mongo_eval "$script" 2>/dev/null | tail -n1)" == "$expected" ]]; then return 0; fi
    sleep 2
  done
  fail "Timed out waiting for ${description}"
}

[[ -n "$CONTAINER" ]] || CONTAINER=$(detect_container)
docker inspect "$CONTAINER" >/dev/null 2>&1 || fail "Container '${CONTAINER}' not found"
[[ "$(inspect '{{.State.Running}}')" == "true" ]] || fail "Container '${CONTAINER}' is not running"

CURRENT_SET=$(docker exec "$CONTAINER" mongosh --quiet --eval 'db.hello().setName || ""' | tail -n1)
if [[ -n "$CURRENT_SET" ]]; then
  log "'${CONTAINER}' is already a member of replica set '${CURRENT_SET}'. Nothing to do."
  exit 0
fi

IMAGE=$(inspect '{{.Config.Image}}')
HOSTNAME_IN_SET="${CONTAINER}:27017"
HAS_AUTH=false
if inspect '{{range .Config.Env}}{{println .}}{{end}}' | grep -q '^MONGO_INITDB_ROOT_USERNAME='; then HAS_AUTH=true; fi
COMPOSE_PROJECT=$(inspect '{{index .Config.Labels "com.docker.compose.project"}}' 2>/dev/null || true)
COMPOSE_SERVICE=$(inspect '{{index .Config.Labels "com.docker.compose.service"}}' 2>/dev/null || true)
COMPOSE_DIR=$(inspect '{{index .Config.Labels "com.docker.compose.project.working_dir"}}' 2>/dev/null || true)
COMPOSE_FILES=$(inspect '{{index .Config.Labels "com.docker.compose.project.config_files"}}' 2>/dev/null || true)
mapfile -t ORIGINAL_CMD < <(inspect '{{range .Config.Cmd}}{{println .}}{{end}}' | sed '/^$/d')
[[ ${#ORIGINAL_CMD[@]} -gt 0 ]] || ORIGINAL_CMD=(mongod)
[[ "${ORIGINAL_CMD[0]}" == "mongod" || "${ORIGINAL_CMD[0]}" == --* ]] \
  || fail "Unexpected container command '${ORIGINAL_CMD[*]}'. Add --replSet manually."
[[ "${ORIGINAL_CMD[0]}" == "mongod" ]] || ORIGINAL_CMD=(mongod "${ORIGINAL_CMD[@]}")

NEW_CMD=("${ORIGINAL_CMD[@]}" --replSet "$SET_NAME")
printf '%s\n' "${ORIGINAL_CMD[@]}" | grep -qx -- '--bind_ip_all' || NEW_CMD+=(--bind_ip_all)
[[ "$HAS_AUTH" == true ]] && NEW_CMD+=(--keyFile "$KEYFILE_IN_CONTAINER")

log "Container      : ${CONTAINER} (${IMAGE})"
log "Managed by     : ${COMPOSE_PROJECT:+compose project '${COMPOSE_PROJECT}', service '${COMPOSE_SERVICE}' in ${COMPOSE_DIR}}${COMPOSE_PROJECT:-docker run}"
log "Authentication : ${HAS_AUTH}"
log "Current command: ${ORIGINAL_CMD[*]}"
log "New command    : ${NEW_CMD[*]}"
log "Replica set    : ${SET_NAME}, member ${HOSTNAME_IN_SET}"

if [[ "$APPLY" != true ]]; then
  log "Dry run only. Re-run with --apply to perform the change (MongoDB restarts once, about 10 seconds)."
  exit 0
fi

# 1. Backup
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
BACKUP_FILE="${BACKUP_DIR}/${CONTAINER}-pre-replica-set-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
log "Dumping every database to ${BACKUP_FILE}"
docker exec "$CONTAINER" sh -c '
  PW="${MONGO_INITDB_ROOT_PASSWORD:-}"
  if [ -z "$PW" ] && [ -n "${MONGO_INITDB_ROOT_PASSWORD_FILE:-}" ]; then PW="$(cat "$MONGO_INITDB_ROOT_PASSWORD_FILE")"; fi
  if [ -n "${MONGO_INITDB_ROOT_USERNAME:-}" ]; then
    exec mongodump --quiet --username "$MONGO_INITDB_ROOT_USERNAME" --password "$PW" --authenticationDatabase admin --archive --gzip
  fi
  exec mongodump --quiet --archive --gzip
' > "$BACKUP_FILE" || { rm -f "$BACKUP_FILE"; fail "mongodump failed, nothing was changed"; }
[[ -s "$BACKUP_FILE" ]] || fail "Backup is empty, nothing was changed"
chmod 600 "$BACKUP_FILE"

# 2. Keyfile (internal authentication between members, mandatory once auth is on)
mkdir -p "$STATE_DIR"
chmod 700 "$STATE_DIR"
KEYFILE_ON_HOST="${STATE_DIR}/keyfile"
if [[ "$HAS_AUTH" == true && ! -s "$KEYFILE_ON_HOST" ]]; then
  log "Generating ${KEYFILE_ON_HOST}"
  openssl rand -base64 756 > "$KEYFILE_ON_HOST"
fi
if [[ -s "$KEYFILE_ON_HOST" ]]; then
  chown "${MONGO_UID}:${MONGO_UID}" "$KEYFILE_ON_HOST"
  chmod 400 "$KEYFILE_ON_HOST"
fi

# 3. Recreate the container with the replica set flags
if [[ -n "$COMPOSE_PROJECT" ]]; then
  OVERRIDE_FILE="${STATE_DIR}/${COMPOSE_PROJECT}.replica-set.override.yml"
  {
    echo "# Generated by Vext-platform infra/mongo/enable-replica-set.sh. Keep this file in every 'docker compose' call for this project."
    echo "services:"
    echo "  ${COMPOSE_SERVICE}:"
    printf '    command: ['
    printf '"%s", ' "${NEW_CMD[@]}" | sed 's/, $//'
    echo ']'
    if [[ "$HAS_AUTH" == true ]]; then
      echo "    volumes:"
      echo "      - ${KEYFILE_ON_HOST}:${KEYFILE_IN_CONTAINER}:ro"
    fi
  } > "$OVERRIDE_FILE"
  COMPOSE_ARGS=(--project-name "$COMPOSE_PROJECT" --project-directory "$COMPOSE_DIR")
  IFS=',' read -r -a FILES <<<"$COMPOSE_FILES"
  for file in "${FILES[@]}"; do COMPOSE_ARGS+=(-f "$file"); done
  COMPOSE_ARGS+=(-f "$OVERRIDE_FILE")
  log "Recreating service '${COMPOSE_SERVICE}' with ${OVERRIDE_FILE}"
  docker compose "${COMPOSE_ARGS[@]}" up -d --no-deps --force-recreate "$COMPOSE_SERVICE"
else
  RUN_ARGS=(--detach --name "$CONTAINER")
  RESTART=$(inspect '{{.HostConfig.RestartPolicy.Name}}')
  [[ -n "$RESTART" && "$RESTART" != "no" ]] && RUN_ARGS+=(--restart "$RESTART")
  while IFS= read -r env; do [[ -n "$env" ]] && RUN_ARGS+=(--env "$env"); done < <(inspect '{{range .Config.Env}}{{println .}}{{end}}')
  while IFS= read -r mount; do [[ -n "$mount" ]] && RUN_ARGS+=(--mount "$mount"); done < <(inspect '{{range .Mounts}}{{if eq .Type "volume"}}type=volume,source={{.Name}},target={{.Destination}}{{else}}type=bind,source={{.Source}},target={{.Destination}}{{if not .RW}},readonly{{end}}{{end}}{{println}}{{end}}')
  while IFS= read -r port; do [[ -n "$port" ]] && RUN_ARGS+=(--publish "$port"); done < <(inspect '{{range $p, $b := .HostConfig.PortBindings}}{{range $b}}{{if .HostIp}}{{.HostIp}}:{{end}}{{.HostPort}}:{{$p}}{{println}}{{end}}{{end}}')
  [[ "$HAS_AUTH" == true ]] && RUN_ARGS+=(--mount "type=bind,source=${KEYFILE_ON_HOST},target=${KEYFILE_IN_CONTAINER},readonly")
  mapfile -t NETWORKS < <(inspect '{{range $n, $c := .NetworkSettings.Networks}}{{println $n}}{{end}}' | sed '/^$/d')
  RUN_ARGS+=(--network "${NETWORKS[0]}")
  RENAMED="${CONTAINER}-pre-rs-$(date -u +%s)"
  log "Stopping ${CONTAINER} (kept as ${RENAMED} for rollback)"
  docker stop --time 60 "$CONTAINER" >/dev/null
  docker rename "$CONTAINER" "$RENAMED"
  docker update --restart no "$RENAMED" >/dev/null
  if ! docker run "${RUN_ARGS[@]}" "$IMAGE" "${NEW_CMD[@]}" >/dev/null; then
    log "Start failed, restoring the previous container"
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
    docker rename "$RENAMED" "$CONTAINER"
    docker start "$CONTAINER" >/dev/null
    fail "Could not start MongoDB with --replSet; the previous container is running again"
  fi
  for network in "${NETWORKS[@]:1}"; do docker network connect "$network" "$CONTAINER"; done
fi

# 4. Initiate the set
wait_for "MongoDB to accept connections" 'db.adminCommand({ ping: 1 }).ok' "1"
log "Initiating replica set ${SET_NAME}"
mongo_eval "try { rs.status().ok } catch (e) { rs.initiate({ _id: '${SET_NAME}', members: [{ _id: 0, host: '${HOSTNAME_IN_SET}' }] }).ok }" >/dev/null
wait_for "the node to become PRIMARY" 'db.hello().isWritablePrimary' "true"

log "Replica set '${SET_NAME}' is up; ${CONTAINER} is PRIMARY."
log "Backup: ${BACKUP_FILE}"
[[ -n "$COMPOSE_PROJECT" ]] && log "IMPORTANT: add '-f ${OVERRIDE_FILE}' to every future 'docker compose' call of project '${COMPOSE_PROJECT}', or copy its content into the compose file."
[[ -z "$COMPOSE_PROJECT" ]] && log "Once everything works: docker rm ${RENAMED}"
log "Restart the applications that cache the topology (Vext: docker restart vext-backend vext-ws)."
