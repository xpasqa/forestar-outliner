#!/usr/bin/env bash
# Build the web app and deploy it to Cloudflare Pages, wired to the API on the VM.
#
#   bash deploy/pages.sh ubuntu@<vm-public-ip> [project-name]
#
# First time: run `pnpm exec wrangler login` (opens Cloudflare in your browser).
set -euo pipefail

TARGET="${1:?usage: pages.sh user@vm-ip [project-name]}"
PROJECT="${2:-forestar}"
cd "$(dirname "$0")/.."

# Read the API hostname and proxy secret from the VM (never stored locally).
API_HOST=$(ssh "$TARGET" "grep '^API_HOST=' ~/forestar/deploy/vm/.env | cut -d= -f2")
PROXY_SECRET=$(ssh "$TARGET" "grep '^PROXY_SECRET=' ~/forestar/deploy/vm/.env | cut -d= -f2")
[ -n "$API_HOST" ] && [ -n "$PROXY_SECRET" ] || { echo "Run deploy/vm/deploy.sh first."; exit 1; }

pnpm build

# Create the project once (ignore "already exists").
pnpm exec wrangler pages project create "$PROJECT" --production-branch main >/dev/null 2>&1 || true

printf '%s' "https://$API_HOST" | pnpm exec wrangler pages secret put API_ORIGIN --project-name "$PROJECT"
printf '%s' "$PROXY_SECRET" | pnpm exec wrangler pages secret put PROXY_SECRET --project-name "$PROJECT"

pnpm exec wrangler pages deploy dist --project-name "$PROJECT" --branch main
echo
echo "✓ Deployed. Open https://$PROJECT.pages.dev (the app is at /app/)."
