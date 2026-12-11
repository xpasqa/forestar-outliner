#!/usr/bin/env bash
# Deploys a prebuilt Forestar image from GHCR to the FISIP server. Nothing is built here.
#
#   ~/forestar/bin/deploy.sh sha-5a81014     deploy that commit's image
#   ~/forestar/bin/deploy.sh                 show the current and previous tag
#
# Rollback is the same command with the previous tag, which this script prints.
# Migrations run inside the API on start (under an advisory lock).
set -euo pipefail

COMPOSE_DIR="${FORESTAR_COMPOSE_DIR:-$HOME/forestar}"
IMAGE="${FORESTAR_IMAGE:-ghcr.io/xpasqa/forestar-outliner}"
KEEP_IMAGES="${FORESTAR_KEEP_IMAGES:-3}"
# GHCR login for the xpasqa account lives in its own Docker config: the server's
# default config is logged in to ghcr.io as FISIP's account. Shared with Publion
# (same account; PAT with read:packages only).
export DOCKER_CONFIG="${FORESTAR_DOCKER_CONFIG:-$HOME/.docker-publion}"

ENV_FILE="$COMPOSE_DIR/.env"
log() { printf '%s deploy: %s\n' "$(date -u +%H:%M:%S)" "$*"; }
current_tag() { { sed -n 's/^APP_TAG=//p' "$ENV_FILE" 2>/dev/null || true; } | tr -d '"' | tail -1; }
previous_tag() { { sed -n 's/^# previous APP_TAG=//p' "$ENV_FILE" 2>/dev/null || true; } | tail -1; }

cd "$COMPOSE_DIR"

TAG="${1:-}"
if [ -z "$TAG" ]; then
  echo "current:  ${IMAGE}:$(current_tag)"
  echo "previous: ${IMAGE}:$(previous_tag)"
  exit 0
fi
case "$TAG" in
  sha-*|production) ;;
  *) echo "deploy: tag must look like sha-<commit> (or production)" >&2; exit 1 ;;
esac

OLD="$(current_tag)"
log "pulling ${IMAGE}:${TAG}"
docker pull -q "${IMAGE}:${TAG}" >/dev/null

touch "$ENV_FILE"
sed -i -e '/^APP_TAG=/d' -e '/^# previous APP_TAG=/d' "$ENV_FILE"
[ -n "$OLD" ] && echo "# previous APP_TAG=$OLD" >> "$ENV_FILE"
echo "APP_TAG=$TAG" >> "$ENV_FILE"
trap 'log "FAILED. Roll back with: $0 ${OLD:-<previous tag>}"' ERR

log "starting app"
docker compose up -d app

# /readyz answers 200 once the API reached Postgres and ran migrations. The image
# has no shell or curl, so ask from the shared Caddy container (it has wget).
healthy() { docker exec infra-caddy-1 wget -q -T 3 -O /dev/null http://forestar-app:8080/readyz 2>/dev/null; }
log "waiting for the app to answer"
up=0
for _ in $(seq 1 30); do
  if healthy; then up=1; break; fi
  sleep 2
done
if [ "$up" -ne 1 ]; then
  docker compose logs --tail=40 app
  log "app did not answer within 60s. Roll back with: $0 ${OLD:-<previous tag>}"
  exit 1
fi
log "ok: ${IMAGE}:${TAG} is serving (previous: ${OLD:-none})"

# Keep the newest KEEP_IMAGES Forestar images (the running one included).
docker image ls "$IMAGE" --format '{{.ID}}' | awk '!seen[$0]++' | tail -n +"$((KEEP_IMAGES + 1))" \
  | xargs -r docker image rm >/dev/null 2>&1 || true
