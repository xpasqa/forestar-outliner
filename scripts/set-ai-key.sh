#!/usr/bin/env bash
# Ask for the SumoPod API key (hidden input), save it to .env, restart the API.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -f .env ] || cp .env.example .env

read -rsp "SumoPod API key (sk-...): " KEY
echo
if [[ ! "$KEY" =~ ^sk-[A-Za-z0-9_-]+$ ]]; then
  echo "That doesn't look like a SumoPod key (should start with sk-). Nothing saved."
  exit 1
fi

if grep -q '^SUMOPOD_API_KEY=' .env; then
  tmp=$(mktemp)
  awk -v k="$KEY" '/^SUMOPOD_API_KEY=/{print "SUMOPOD_API_KEY=" k; next} {print}' .env > "$tmp"
  mv "$tmp" .env
else
  echo "SUMOPOD_API_KEY=$KEY" >> .env
fi
unset KEY
chmod 600 .env
echo "Saved to .env"

docker compose up -d api
sleep 3
docker compose logs api 2>/dev/null | grep -oE '"msg":"ai (enabled|disabled)[^"]*"' | tail -1
