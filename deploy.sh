#!/usr/bin/env bash
# deploy.sh — запуск из корня проекта на локальном ПК.
# Подключается к серверу hshp (37.46.18.79), отправляет исходники,
# пересобирает Docker-образ и запускает приложение на порту 3000 как systemd-сервис.
set -euo pipefail

HOST="37.46.18.79"
USER="root"
PORT="22"
SSH_KEY="$HOME/.ssh/id_ed25519"
REMOTE_DIR="/opt/big-vibe-video"
PROJECT_ROOT="$(cd "$(dirname "$0")" && pwd)"

log() { echo ">>> $*"; }

if [ ! -f "$PROJECT_ROOT/package.json" ]; then
  echo "запустите скрипт из корня проекта (нет package.json)" >&2
  exit 1
fi

if [ ! -f "$SSH_KEY" ]; then
  echo "SSH-ключ не найден: $SSH_KEY" >&2
  exit 1
fi

RSYNC_EXCLUDES=(
  --exclude=".git"
  --exclude=".pi"
  --exclude="node_modules"
  --exclude="dist"
  --exclude=".DS_Store"
  --exclude="tools/out"
)

log "проверка порта 3000 на сервере $HOST"
if ssh -o BatchMode=yes -i "$SSH_KEY" "$USER@$HOST" "ss -ltn 2>/dev/null | grep -q ':3000'"; then
  echo "порт 3000 уже занят, освобождаю…"
  ssh -i "$SSH_KEY" "$USER@$HOST" "docker stop big-vibe-video 2>/dev/null || true" >/dev/null
fi

log "создание целевой директории на сервере"
ssh -i "$SSH_KEY" "$USER@$HOST" "mkdir -p $REMOTE_DIR"

log "синхронизация исходников на сервер (порт $PORT)"
rsync -az --delete -e "ssh -i $SSH_KEY -p $PORT" \
  "${RSYNC_EXCLUDES[@]}" \
  "$PROJECT_ROOT/" "$USER@$HOST:$REMOTE_DIR/"

log "сборка и запуск контейнера на сервере"
ssh -i "$SSH_KEY" "$USER@$HOST" "cd $REMOTE_DIR && docker compose up -d --build"

log "установка systemd-сервиса (автозапуск вместе с сервером)"
ssh -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "cd $REMOTE_DIR && cp deploy/big-vibe-video.service /etc/systemd/system/big-vibe-video.service && systemctl daemon-reload && systemctl enable big-vibe-video && systemctl restart big-vibe-video"

sleep 3

log "проверка: приложение отвечает на порту 3000"
HTTP_CODE=$(ssh -i "$SSH_KEY" "$USER@$HOST" "curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/" || true)
if [ "$HTTP_CODE" = "200" ]; then
  echo "ГОТОВО: приложение развёрнуто на http://$HOST:3000 (HTTP 200)"
else
  echo "ОШИБКА: приложение не отвечает (HTTP $HTTP_CODE)" >&2
  exit 1
fi
