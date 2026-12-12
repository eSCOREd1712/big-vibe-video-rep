# big-vibe-video — todo-лист на Vue 3 + Node/SQLite

## Что это
Vue 3 SPA со списком задач: добавление/удаление, отметка выполнения, фильтры (все/активные/выполненные),
подсчёт оставшихся. Задачи хранятся **в SQLite на сервере** — общая таблица на всех,
без аутентификации и привязки к пользователю. Фронтенд общается с backend через REST API `/api/tasks`.

## Стек и структура
- **apps/frontend** — Vue 3 (Composition API, SFC), Vite 8, Tailwind CSS 4.
  Все запросы к `/api` — на backend (в dev — через proxy Vite).
- **apps/backend** — Node-сервер **без npm-зависимостей**: встроенный `node:sqlite` (Node ≥22.12),
  `node:http`, раздача статики. `src/server.js` (маршруты), `src/db.js` (SQLite, WAL, таблица tasks),
  `src/static.js` (dist + SPA-fallback).
- Локальная БД: `apps/backend/data/todo.db` — в `.gitignore`.
- Node: `>=22.12.0` (встроенный sqlite).

## Запуск локально (нативный JS, БЕЗ docker)
```bash
npm run dev              # backend :4000 + frontend :3000 разом
# или по отдельности:
npm run dev:backend      # API на http://localhost:4000
npm run dev:frontend     # SPA на http://localhost:3000, /api проксируется на 4000
```
`node:sqlite` в Node 26 пишет warning «experimental» — это нормально.

## Как запущен на бою
**Сервер hshp:** IP, SSH-пользователь/порт/ключ и домен проекта — в **`.env`** в корне проекта
(IP адрес и домен живут только там; агенту знать их не нужно — деплой настроен на уровне конфигурации:
`deploy.sh` и docker compose читают `.env` сами).

- **Один docker-образ** `big-vibe-video` (Dockerfile): внутри Node-сервер,
  который `/api/*` отдаёт сам, а всё остальное — собранный фронтенд (SPA-fallback на index.html).
- Контейнер слушает `:3000` (expose, наружу НЕ публикуется). Наружу торчит только **nginx-proxy**
  (порты 80/443, TLS Let's Encrypt) — стек `deploy/nginx-proxy/` на сервере в `/opt/nginx-proxy`.
- Домен из `.env` (`DOMAIN`) указывает на IP из `.env` (`HOST_IP`); в docker-compose
  домен подставляется из `.env`: `VIRTUAL_HOST=${DOMAIN}` (значения — при деплое).
  `VIRTUAL_PORT=3000`.
- **SQLite как volume**: `todo-data` → `/app/data` (docker-compose, сервис `web`).
  База переживает пересоздание контейнера.
- systemd-сервисы: `nginx-proxy.service`, `big-vibe-video.service` (зависит от прокси, Restart=on-failure) —
  автозапуск вместе с сервером.

Файлы на сервере:
- `/opt/big-vibe-video/` — исходники + docker-compose.yml (volume todo-data)
- `/opt/nginx-proxy/` — стек прокси + acme-companion
- Юниты: `/etc/systemd/system/nginx-proxy.service`, `big-vibe-video.service`

## Как обновлять бой
Из корня проекта:
```bash
./deploy.sh          # или: npm run deploy
```
Скрипт: синхронизирует исходники на сервер (без node_modules, dist, .git, .pi, apps/backend/data),
собирает образ, `docker compose up -d --build` (домен и IP берутся из `.env`), обновляет systemd-юниты (сначала прокси,
затем приложение — сеть nginx-proxy создаётся прокси), ждёт и проверяет
прод-URL из `.env` и `/api/health` (HTTP 200).

Важно: не синхронизировать/не затирать `apps/backend/data` — на бою БД в volume,
этот путь исключён из rsync.

## Полезные команды на сервере
```bash
# IP, домен и SSH-данные — в .env проекта
docker logs -f big-vibe-video            # логи приложения
docker exec -it big-vibe-video node -e "..."   # внутрь контейнера
systemctl restart big-vibe-video nginx-proxy
docker volume inspect big-vibe-video_todo-data
```

## Реализация через субагента-кодера

Для объёмных задач по коду (реализация задач из `tasks/`, крупных фич, многофайловых
правок) реализацию выполняет субагент **`coder`** (глобальный, определён в
`~/.pi/agent/agents/coder.md`, доступен во всех проектах; модель —
`openrouter/z-ai/glm-5.3-flash`, можно поменять в этом файле).
Родительская сессия (оркестратор) передаёт ему точечное задание; `coder` пишет код
и добивается билда/запуска, но функциональность по критериям приёмки проверяет
оркестратор. Скиллы task-solver и task-batch-solver тоже направляют написание кода
через этого субагента.

## Тестирование
Jest 30: unit (`tests/unit/`) + e2e через HTTP API (`tests/e2e/`, свой backend на :4100 с временной БД).
- `npm test` — весь набор (после каждого функционала и перед деплоем)
- `npm run test:unit` / `npm run test:e2e`
Подробно: как писать и запускать — **docs/testing.md** (обязательно прочитать перед созданием тестов).

## API
- `GET /api/health` — живость
- `GET|POST /api/tasks` — список / создать `{text}`
- `GET|PATCH|DELETE /api/tasks/:id` — одна задача (`PATCH`: `{text?, done?}`)
- `DELETE /api/tasks?done=true` — удалить все выполненные

## Файлы инфраструктуры
- `Dockerfile` — один образ: build фронтенда (node:22-alpine) → рантайм backend + dist
- `docker-compose.yml` — сервис web, volume todo-data, VIRTUAL_HOST, healthcheck
- `deploy/nginx-proxy/` — docker-compose прокси + letsencrypt, его systemd-юнит
- `deploy/big-vibe-video.service` — systemd-юнит приложения
- `deploy.sh` — деплой одной командой

## Реестр
Детали проекта: `~/pi-hub/projects/big-vibe-video.md`
