#!/usr/bin/env bash
# Открыть Grafana через SSH-туннель с локальной машины.
# Запуск: ./deploy/monitoring/grafana.sh   (из корня проекта или откуда угодно)
# Данные SSH/домен читаются из .env проекта (HOST_IP, SSH_PORT, SSH_KEY, SSH_USER).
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
: "${SSH_KEY:?SSH_KEY is required}"
: "${SSH_USER:?SSH_USER is required}"

LOCAL_PORT=3001

# Порт уже занят? Считаем, что туннель уже работает.
if lsof -nP -iTCP:"$LOCAL_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Порт $LOCAL_PORT уже занят — вероятно, туннель уже открыт."
  echo "Grafana: http://localhost:$LOCAL_PORT"
  open "http://localhost:$LOCAL_PORT" 2>/dev/null || true
  exit 0
fi

echo "==> Туннель: localhost:$LOCAL_PORT -> $SSH_USER@$HOST_IP:3001 (Grafana)"
echo "    Для остановки: Ctrl+C"
(
  sleep 2
  open "http://localhost:$LOCAL_PORT" 2>/dev/null || \
    echo "    Открой в браузере: http://localhost:$LOCAL_PORT"
) &

ssh -N \
  -L "$LOCAL_PORT":127.0.0.1:3001 \
  -p "$SSH_PORT" \
  -i "$SSH_KEY" \
  -o ExitOnForwardFailure=yes \
  -o ServerAliveInterval=30 \
  "$SSH_USER@$HOST_IP"
