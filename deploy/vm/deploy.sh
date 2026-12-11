#!/usr/bin/env bash
# Deploy (or update) the Forestar API on an Oracle Cloud "Always Free" Ubuntu VM.
#
#   bash deploy/vm/deploy.sh ubuntu@<vm-public-ip> https://<your-project>.pages.dev
#
# Run it from your laptop. It copies the server code to the VM over SSH,
# installs Docker the first time, opens ports 80/443 in the VM firewall,
# creates secrets once, and starts Postgres + API + Caddy (HTTPS).
# Safe to run again for updates: secrets and data are kept.
set -euo pipefail

TARGET="${1:?usage: deploy.sh user@vm-ip https://<project>.pages.dev}"
PUBLIC_URL="${2:?usage: deploy.sh user@vm-ip https://<project>.pages.dev}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
HOST="${TARGET#*@}"
# Free HTTPS hostname that resolves to the VM, e.g. 129-146-1-2.sslip.io.
API_HOST="${API_HOST:-${HOST//./-}.sslip.io}"

echo "→ Copying code to $TARGET"
ssh "$TARGET" 'mkdir -p ~/forestar/deploy/vm ~/forestar/server'
rsync -az --delete --exclude '*_test.go' "$ROOT/server/" "$TARGET:forestar/server/"
rsync -az "$ROOT/deploy/vm/docker-compose.yml" "$ROOT/deploy/vm/Caddyfile" "$TARGET:forestar/deploy/vm/"

echo "→ Preparing the VM"
ssh "$TARGET" API_HOST="$API_HOST" PUBLIC_URL="$PUBLIC_URL" 'bash -s' <<'REMOTE'
set -euo pipefail
cd ~/forestar/deploy/vm

if ! command -v docker >/dev/null; then
  echo "  installing Docker (Ubuntu packages)…"
  sudo apt-get update -qq
  sudo apt-get install -y -qq docker.io docker-compose-v2 iptables-persistent
  sudo usermod -aG docker "$USER"
fi

# Oracle's Ubuntu images block everything but SSH in iptables; open HTTP/HTTPS once.
for port in 80 443; do
  if ! sudo iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null; then
    sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport "$port" -j ACCEPT
  fi
done
sudo netfilter-persistent save >/dev/null 2>&1 || true

# Secrets are generated once and kept on the VM (never in git).
if [ ! -f .env ]; then
  umask 077
  {
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
    echo "FORESTAR_SECRET_KEY=$(openssl rand -base64 32)"
    echo "PROXY_SECRET=$(openssl rand -hex 32)"
  } > .env
  echo "  created secrets in ~/forestar/deploy/vm/.env (back this file up)"
fi
# Hostnames can change between runs; secrets stay.
sed -i '/^API_HOST=/d;/^PUBLIC_URL=/d' .env
echo "API_HOST=$API_HOST" >> .env
echo "PUBLIC_URL=$PUBLIC_URL" >> .env

sudo docker compose up -d --build
sudo docker compose ps --format '  {{.Service}}: {{.State}}'
REMOTE

echo
echo "✓ API is starting at https://$API_HOST (Caddy gets the certificate on first request)."
echo "  Next: bash deploy/pages.sh   (it reads the proxy secret from the VM)"
echo "  API origin for Pages: https://$API_HOST"
