#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$#" -ne 5 ]]; then
  echo "Usage: deploy-jarvis-image.sh DEPLOY_DIR TARGET_IMAGE TARGET_SHA DOCKER_CONFIG_DIR GITHUB_REPOSITORY" >&2
  exit 2
fi

DEPLOY_DIR="$1"
TARGET_IMAGE="$2"
TARGET_SHA="$3"
DOCKER_CONFIG_DIR="$4"
GITHUB_REPOSITORY="$5"

if [[ "$DEPLOY_DIR" != /* || "$DEPLOY_DIR" == *".."* ]]; then
  echo "Deployment directory must be a safe absolute path." >&2
  exit 2
fi
if [[ ! "$TARGET_SHA" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Target commit SHA is invalid." >&2
  exit 2
fi
if [[ "$TARGET_IMAGE" != *":sha-$TARGET_SHA" ]]; then
  echo "Target image must use the exact commit-SHA tag." >&2
  exit 2
fi
if [[ ! "$GITHUB_REPOSITORY" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  echo "GitHub repository name is invalid." >&2
  exit 2
fi
if [[ ! -r "$DEPLOY_DIR/.env" ]]; then
  echo "Private runtime .env file not found or not readable in $DEPLOY_DIR." >&2
  exit 2
fi

export DOCKER_CONFIG="$DOCKER_CONFIG_DIR"
TEMP_DIR="$(mktemp -d)"
COMPOSE_FILE="$TEMP_DIR/docker-compose.yml"

cleanup() {
  docker logout >/dev/null 2>&1 || true
  rm -rf -- "$DOCKER_CONFIG_DIR" "$TEMP_DIR"
}
trap cleanup EXIT

curl --fail --silent --show-error --location --retry 3 \
  "https://raw.githubusercontent.com/$GITHUB_REPOSITORY/$TARGET_SHA/docker-compose.yml" \
  --output "$COMPOSE_FILE"

compose() {
  local image="$1"
  shift
  JARVIS_IMAGE="$image" docker compose \
    --project-directory "$DEPLOY_DIR" \
    --env-file "$DEPLOY_DIR/.env" \
    --file "$COMPOSE_FILE" \
    "$@"
}

docker compose version >/dev/null
compose "$TARGET_IMAGE" config --quiet

PREVIOUS_IMAGE="$(docker inspect --format='{{.Config.Image}}' jarvis-command 2>/dev/null || true)"
CURRENT_HEALTH="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' jarvis-command 2>/dev/null || true)"

if [[ "$PREVIOUS_IMAGE" == "$TARGET_IMAGE" && "$CURRENT_HEALTH" == "healthy" ]]; then
  echo "Jarvis is already running the requested image and is healthy."
  exit 0
fi

wait_for_health() {
  local attempt status
  for attempt in $(seq 1 36); do
    status="$(docker inspect --format='{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' jarvis-command 2>/dev/null || true)"
    if [[ "$status" == "healthy" ]]; then
      return 0
    fi
    if [[ "$status" == "unhealthy" || "$status" == "exited" || "$status" == "dead" ]]; then
      return 1
    fi
    sleep 5
  done
  return 1
}

rollback() {
  if [[ -z "$PREVIOUS_IMAGE" ]]; then
    echo "No previous container image was available for automatic rollback." >&2
    return 0
  fi

  echo "Attempting rollback to $PREVIOUS_IMAGE." >&2
  if ! docker image inspect "$PREVIOUS_IMAGE" >/dev/null 2>&1; then
    docker pull "$PREVIOUS_IMAGE" || return 1
  fi
  compose "$PREVIOUS_IMAGE" up --detach --no-build --no-deps jarvis-command || return 1
  wait_for_health
}

echo "Pulling $TARGET_IMAGE."
compose "$TARGET_IMAGE" pull jarvis-command

echo "Recreating only the jarvis-command service."
if ! compose "$TARGET_IMAGE" up --detach --no-build --no-deps jarvis-command; then
  docker logs --tail 120 jarvis-command >&2 || true
  rollback || echo "Automatic rollback did not complete successfully." >&2
  exit 1
fi

if ! wait_for_health; then
  echo "Jarvis did not become healthy. Recent container logs:" >&2
  docker logs --tail 120 jarvis-command >&2 || true
  rollback || echo "Automatic rollback did not complete successfully." >&2
  exit 1
fi

echo "Deployment successful: $TARGET_IMAGE"
