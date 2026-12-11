#!/usr/bin/env bash
# deploy.sh — запуск из корня проекта на локальном ПК.
# Подключается к серверу hshp (IP/домен — в .env), отправляет исходники,
# разворачивает стек nginx-proxy + nginx-proxy-letsencrypt,
# собирает проект и запускает его через docker compose с VIRTUAL_HOST.
# Приложение доступно по прод-URL из .env (TLS Let's Encrypt).
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "$0")" && pwd)"

# IP, домен и SSH-параметры — в .env проекта (не в документации и не в git)
ENV_FILE="$PROJECT_ROOT/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "нет $ENV_FILE — скопируйте .env.example в .env и заполните" >&2
  exit 1
fi
# shellcheck disable=SC1091
set -a; source "$ENV_FILE"; set +a
HOST="$HOST_IP"
USER="$SSH_USER"
PORT="$SSH_PORT"
SSH_KEY="$SSH_KEY"
PROJECT_REMOTE_DIR="/opt/big-vibe-video"
PROXY_REMOTE_DIR="/opt/nginx-proxy"

log() { echo ">>> $*"; }

if [ ! -f "$PROJECT_ROOT/package.json" ]; then
  echo "запустите скрипт из корня проекта (нет package.json)" >&2
  exit 1
fi

if [ ! -f "$SSH_KEY" ]; then
  echo "SSH-ключ не найден: $SSH_KEY" >&2
  exit 1
fi

if [ -z "${HOST_IP:-}" ] || [ -z "${DOMAIN:-}" ]; then
  echo "в .env должны быть HOST_IP и DOMAIN" >&2
  exit 1
fi

RSYNC_EXCLUDES=(
  --exclude=".git"
  --exclude=".pi"
  --exclude="node_modules"
  --exclude="dist"
  --exclude=".DS_Store"
  --exclude="tools/out"
  --exclude="apps/frontend/node_modules"
  --exclude="apps/backend/node_modules"
  --exclude="apps/backend/data"
)

log "проверка портов 80/443 на сервере $HOST"
for p in 80 443; do
  if ssh -o BatchMode=yes -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "ss -ltn 2>/dev/null | grep -q ':$p '"; then
    echo "порт $p занят — проверяю, что это docker-proxy (иначе останов)"
    ssh -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "ss -ltnp | grep ':$p ' | grep -q docker-proxy || { echo 'порт $p занят не docker'; exit 1; }"
  fi
done

log "создание директорий на сервере"
ssh -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "mkdir -p $PROJECT_REMOTE_DIR $PROXY_REMOTE_DIR/{certs,vhost,html,acme}"

log "1. синхронизация стека nginx-proxy на сервер"
rsync -az -e "ssh -i $SSH_KEY -p $PORT" \
  --exclude=".git" --exclude=".pi" --exclude="node_modules" --exclude="dist" --exclude=".DS_Store" --exclude="tools/out" \
  "$PROJECT_ROOT/deploy/nginx-proxy/" "$USER@$HOST:$PROXY_REMOTE_DIR/"

log "2. запуск/перезапуск nginx-proxy и letsencrypt"
ssh -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "cd $PROXY_REMOTE_DIR && docker compose up -d"

log "3. ожидание готовности прокси (порты 80/443)"
for i in $(seq 1 12); do
  if ssh -o BatchMode=yes -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "ss -ltn 2>/dev/null | grep -q ':80 ' && ss -ltn 2>/dev/null | grep -q ':443 '"; then
    echo "прокси слушает 80 и 443"
    break
  fi
  sleep 5
done

log "4. синхронизация исходников приложения на сервер"
rsync -az --delete -e "ssh -i $SSH_KEY -p $PORT" \
  "${RSYNC_EXCLUDES[@]}" \
  "$PROJECT_ROOT/" "$USER@$HOST:$PROJECT_REMOTE_DIR/"

log "5. сборка и запуск приложения (через docker compose, VIRTUAL_HOST из .env)"
ssh -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "cd $PROJECT_REMOTE_DIR && docker compose up -d --build"

log "6. установка systemd-сервисов (автозапуск вместе с сервером)"
ssh -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "
  cp $PROXY_REMOTE_DIR/nginx-proxy.service /etc/systemd/system/nginx-proxy.service
  cp $PROJECT_REMOTE_DIR/deploy/big-vibe-video.service /etc/systemd/system/big-vibe-video.service
  systemctl daemon-reload
  systemctl enable nginx-proxy big-vibe-video
  # сначала прокси (он владеет docker-сетью nginx-proxy), затем приложение
  systemctl restart nginx-proxy
"
# ждём, пока сеть nginx-proxy появится и порты 80/443 будут слушать
for i in $(seq 1 12); do
  if ssh -o BatchMode=yes -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "docker network inspect nginx-proxy >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q ':443 '"; then
    echo "прокси готов, сеть nginx-proxy на месте"
    break
  fi
  sleep 5
done
ssh -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "systemctl restart big-vibe-video"

sleep 4

# с несколькими попытками: прокси мог ещё перезагружаться
log "7. проверка HTTPS: https://$DOMAIN/"
HTTP_CODE=""
for i in $(seq 1 6); do
  HTTP_CODE=$(ssh -o BatchMode=yes -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "curl -s -o /dev/null -w '%{http_code}' https://$DOMAIN/ --max-time 15 --insecure" || true)
  [ "$HTTP_CODE" = "200" ] && break
  sleep 5
done
API_CODE=""
for i in $(seq 1 6); do
  API_CODE=$(ssh -o BatchMode=yes -i "$SSH_KEY" -p "$PORT" "$USER@$HOST" "curl -s -o /dev/null -w '%{http_code}' https://$DOMAIN/api/health --max-time 15 --insecure" || true)
  [ "$API_CODE" = "200" ] && break
  sleep 5
done
if [ "$HTTP_CODE" = "200" ] && [ "$API_CODE" = "200" ]; then
  echo "ГОТОВО: приложение развёрнуто на https://$DOMAIN (HTTP $HTTP_CODE, API $API_CODE)"
else
  echo "ОШИБКА: проверка не прошла — / -> $HTTP_CODE, /api/health -> $API_CODE (ожидалось 200/200)" >&2
  exit 1
fi
