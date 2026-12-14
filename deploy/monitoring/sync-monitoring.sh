#!/usr/bin/env bash
# Синхронизация стека мониторинга на прод-сервер и запуск.
# Данные SSH/домен читаются из .env проекта (HOST_IP, SSH_PORT, SSH_USER, SSH_KEY, DOMAIN).
# Не трогает приложение big-vibe-video.
set -euo pipefail

cd "$(dirname "$0")/../.."

if [ ! -f .env ]; then
  echo "ERROR: .env not found in project root" >&2
  exit 1
fi
set -a
# shellcheck disable=SC1091
source .env
set +a

: "${HOST_IP:?HOST_IP is required}"
: "${SSH_PORT:?SSH_PORT is required}"
: "${SSH_USER:?SSH_USER is required}"
: "${SSH_KEY:?SSH_KEY is required}"
: "${DOMAIN:?DOMAIN is required}"

SSH_CMD=(ssh -i "$SSH_KEY" -p "$SSH_PORT" -o BatchMode=yes "$SSH_USER@$HOST_IP")
RSYNC=(rsync -az --delete -e "ssh -i $SSH_KEY -p $SSH_PORT")

echo "==> Syncing deploy/monitoring/ -> $SSH_USER@$HOST_IP:/opt/monitoring/"
"${RSYNC[@]}" \
  --exclude 'data/' \
  --exclude '.DS_Store' \
  deploy/monitoring/ "$SSH_USER@$HOST_IP:/opt/monitoring/"

echo "==> Substituting DOMAIN into prometheus.yml on the server"
"${SSH_CMD[@]}" "sed -i 's|__DOMAIN__|$DOMAIN|g' /opt/monitoring/prometheus.yml"

echo "==> Validating compose config on the server"
"${SSH_CMD[@]}" "cd /opt/monitoring && docker compose config -q"

echo "==> Ensuring monitoring.service"
"${SSH_CMD[@]}" "cp /opt/monitoring/monitoring.service /etc/systemd/system/monitoring.service && systemctl daemon-reload"

echo "==> Ensuring xray-exporter.service (VPN metrics)"
"${SSH_CMD[@]}" "cp /opt/monitoring/xray-exporter.service /etc/systemd/system/xray-exporter.service && systemctl daemon-reload && systemctl enable --now xray-exporter"

echo "==> docker compose up -d"
"${SSH_CMD[@]}" "cd /opt/monitoring && docker compose up -d --remove-orphans"

echo "==> Enabling and starting monitoring.service"
"${SSH_CMD[@]}" "systemctl enable monitoring && systemctl start monitoring"

echo "==> Done. Grafana: ssh -L 3001:127.0.0.1:3001 -p $SSH_PORT $SSH_USER@$HOST_IP"
