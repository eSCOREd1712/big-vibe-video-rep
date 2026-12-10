# big-vibe-video · Todo List

Todo-лист: **Vue 3 + Vite + Tailwind CSS 4** (frontend) и **Node + SQLite** (backend, без зависимостей).
Локально запускаются раздельно (нативный Node), на бою — один docker-образ за nginx-proxy с TLS:

**https://big-vibe.work.gd**

## Локальный запуск

```bash
npm run dev        # backend (:4000) + frontend (:3000) разом
```

Или по отдельности:

```bash
npm run dev:backend     # API на http://localhost:4000, БД: apps/backend/data/todo.db
npm run dev:frontend    # SPA на http://localhost:3000, /api проксируется на 4000
```

Требуется Node.js `>=22.12` (используется встроенный `node:sqlite`).

## Сборка

```bash
npm run build      # apps/frontend/dist/
npm run start:backend   # backend раздаёт и API, и собранную статику на :4000
```

## Возможности

- добавление задач (Enter или кнопка «Добавить»);
- круглая галочка «выполнено» и зачёркивание текста;
- фильтры «Все / Активные / Выполненные» со счётчиками;
- редактирование: двойной клик по тексту, `Enter` — сохранить, `Esc` — отмена;
- удаление одной задачи и массовое «Удалить выполненные»;
- задачи хранятся **в SQLite на сервере** (общая таблица на всех, без аутентификации);
- тёмная тема, шрифт Inter, адаптивная вёрстка.

## Структура

```
apps/
  backend/                  Node-сервер, zero-dependency (node:sqlite)
    src/server.js           HTTP-сервер: /api/* -> API, остальное -> статика SPA
    src/db.js               SQLite: таблица tasks (WAL), репозиторий
    src/static.js           раздача dist + SPA-fallback
    data/todo.db            локальная БД (в .gitignore, в docker — volume)
  frontend/                 Vue SPA
    src/App.vue             шапка, список, пустые/ошибочные состояния
    src/composables/useTasks.js  состояние + запросы к API
    src/components/         TaskForm, TaskItem, FilterBar
    src/style.css           Tailwind + тема
    vite.config.js          плагины, алиас @, порт 3000, proxy /api -> :4000
deploy/                     systemd-юниты, стек nginx-proxy
deploy.sh                   деплой на сервер (сборка + запуск + проверка HTTPS)
Dockerfile                  один образ: backend + собранный фронтенд
docker-compose.yml          бою: volume todo-data для SQLite, VIRTUAL_HOST
```

## API

| Метод | Путь | Описание |
|---|---|---|
| GET | `/api/health` | проверка живости |
| GET | `/api/tasks` | список задач |
| POST | `/api/tasks` | создать `{ "text": "..." }` |
| GET | `/api/tasks/:id` | одна задача |
| PATCH | `/api/tasks/:id` | обновить `{ "text"? , "done"? }` |
| DELETE | `/api/tasks/:id` | удалить задачу |
| DELETE | `/api/tasks?done=true` | удалить все выполненные |

## Бой (сервер hshp, 37.46.18.79)

- один docker-образ `big-vibe-video`: внутри Node-сервер — `/api/*` это API,
  всё остальное раздаёт собранный фронтенд (SPA-fallback на index.html);
- контейнер слушает `:3000`, наружу торчит только nginx-proxy (80/443, TLS Let's Encrypt);
- SQLite в volume `todo-data` → `/app/data` (переживает пересоздание контейнера);
- systemd-сервисы `nginx-proxy` и `big-vibe-video` стартуют вместе с сервером.

Деплой: `npm run deploy` (или `./deploy.sh`) из корня проекта. Подробности — в `AGENTS.md`.

## Самые дешёвые модели OpenRouter

Скрипт `tools/openrouter-cheapest.mjs` берёт **Model Rankings** OpenRouter, среди
топовых моделей считает тарифы со скидками площадок и сортирует от дешёвого к дорогому:

```bash
npm run cheap                                      # топ-30 по рейтингу, дешёвые сверху
node tools/openrouter-cheapest.mjs --popular-top 50
node tools/openrouter-cheapest.mjs --offline       # без сети, из сохранённого ранкинга
node tools/openrouter-cheapest.mjs --refresh       # форс-обновление тарифов и рейтинга
```

В pi это доступно через skill `openrouter-cheapest` и команду `/cheap` расширения
`cheapest-model` (подключение глобально: `npm run cheap:link`).

Подробная инструкция: [`docs/pi-model-and-provider.md`](docs/pi-model-and-provider.md).
