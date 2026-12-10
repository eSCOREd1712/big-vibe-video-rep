# big-vibe-video — todo-лист на Vue 3 + Vite + Tailwind

## Что это
Vue 3 SPA со списком задач: добавление/удаление задач, отметка выполнения, фильтры (все/активные/выполнённые), подсчёт оставшихся задач, плавающее сохранение в `localStorage`.

## Стек
- Vue 3 (Composition API, SFC), Vite 8, Tailwind CSS 4
- Сборка: `npm run build` → `dist/`
- Node: `>=20.19.0 || >=22.12.0`

## Как запущен
**Производство:** сервер `hshp` — `37.46.18.79`, порт SSH 22, пользователь `root`, ключ `~/.ssh/id_ed25519`.
- Приложение: Docker-контейнер `big-vibe-video` (образ `big-vibe-video:latest`), слушает внутри на `3000`, наружу порт не пробрасывается.
- Прокси: `nginx-proxy` + `nginxproxy/acme-companion` в сети `nginx-proxy` на портах `80` и `443`.
- Домен: `big-vibe.work.gd` → `37.46.18.79`, HTTPS через Let's Encrypt (сертификат до 10.03.2027).
- systemd-сервисы: `nginx-proxy.service` и `big-vibe-video.service` — оба включены на автозапуск.

Файлы на сервере:
- `/opt/big-vibe-video/` — исходники проекта + `docker-compose.yml`
- `/opt/nginx-proxy/` — стек прокси + `docker-compose.yml`
- Служебные юниты: `/etc/systemd/system/nginx-proxy.service`, `/etc/systemd/system/big-vibe-video.service`

## Как обновлять
С корня проекта:

```bash
./deploy.sh
```

Что делает скрипт:
1. Проверяет, что порты 80/443 свободны (заняты только `docker-proxy`).
2. Синхронизирует стек `nginx-proxy` на сервер (`/opt/nginx-proxy`).
3. Запускает/перезапускает прокси и letsencrypt-компаньон.
4. Синхронизирует текущие исходники проекта на сервер (`/opt/big-vibe-video`, без `node_modules`, `dist`, `.git`, `.pi`, `tools/out`).
5. Собирает Docker-образ и запускает `docker compose up -d --build`.
6. Ставит systemd-юниты, перезагружает `daemon-reload`, включает на автозапуск, перезапускает сервисы.
7. Проверяет, что `https://big-vibe.work.gd` возвращает `HTTP 200`.

Локальная отладка:
```bash
npm run dev      # http://localhost:3000
npm run build    # сборка в dist/
```

## Файлы инфраструктуры
- `Dockerfile` — многоэтапная сборка (node → nginx)
- `nginx.conf` — раздача статики на 3000 порту, кэш ассетов, SPA-роутинг
- `docker-compose.yml` — сервис `web` с `VIRTUAL_HOST=big-vibe.work.gd`, `external` сеть `nginx-proxy`
- `deploy/nginx-proxy/docker-compose.yml` — стек прокси + letsencrypt
- `deploy/nginx-proxy/nginx-proxy.service` — systemd-юнит прокси
- `deploy/big-vibe-video.service` — systemd-юнит проекта
- `deploy.sh` — скрипт развёртывания

## Реестр
Детали проекта: `~/pi-hub/projects/big-vibe-video.md`
