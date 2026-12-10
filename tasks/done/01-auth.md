# 01. Система регистрации и авторизации: у каждого пользователя свой список задач

## Контекст / зачем
Сейчас приложение — общий список задач на всех: таблица `tasks` без владельцев, любой посетитель видит и правит общий список. Нужны пользователи: каждый регистрируется, входит и ведёт **свой** список.

## Цель
Посетитель регистрируется по email + пароль (регистрация открытая) и сразу попадает в свой список (автовход). Неавторизованный видит форму входа со ссылкой «зарегистрироваться». После входа в шапке — email пользователя и кнопка «Выйти». Чужие задачи недоступны ни в UI, ни через API.

## Acceptance criteria
- [x] `POST /api/auth/register {email, password}` → 201, JSON `{user:{id,email}}`, в ответе `Set-Cookie` с httpOnly сессионным токеном; повторный email → 409
- [x] `POST /api/auth/login` → 200 + cookie; неверный пароль/несуществующий email → 401 без раскрытия, что именно не так
- [x] `GET /api/auth/me` с валидной cookie → 200 `{user:{id,email}}`; без/с битой cookie → 401
- [x] `POST /api/auth/logout` → 204, сессия удалена из БД, cookie сброшен
- [x] `POST /api/tasks` без сессии → 401; с сессией — задача сохраняется с `user_id` владельца
- [x] `GET /api/tasks` возвращает только задачи текущего пользователя
- [x] `PATCH`/`DELETE` задачи другого пользователя → 404 (не 403 — не раскрываем существование)
- [x] После старта новой версии в `tasks` нет старых без владельцев (миграция очистила)
- [x] Вручную: в двух браузерах регистрируются A и B, добавляют задачи — каждый видит только свои; после logout список недоступен
- [x] UI: неавторизованный видит форму входа/регистрации; после регистрации — сразу свой список; в шапке email + «Выйти», выход возвращает на форму входа

## Затрагиваемые файлы
- `apps/backend/src/db.js` — таблицы `users`, `sessions`; колонка `user_id` в `tasks` (+ миграция и очистка); репозитории `usersRepo`, `sessionsRepo`
- `apps/backend/src/auth.js` — **новый**: регистрация, вход, сессии, scrypt-хэши, разбор cookie
- `apps/backend/src/server.js` — маршруты `/api/auth/*`; проверка сессии на всех `/api/tasks*`
- `apps/frontend/src/composables/useAuth.js` — **новый**: состояние сессии, login/register/logout
- `apps/frontend/src/composables/useTasks.js` — загрузка задач только при активной сессии
- `apps/frontend/src/App.vue` — переключение «форма входа ↔ список», шапка пользователя
- `apps/frontend/src/components/LoginForm.vue`, `RegisterForm.vue` — **новые**
- `apps/backend/data/todo.db` — миграция при первом старте (на бою — volume)

## План (шаги)
1. `db.js`: миграция — `ALTER TABLE tasks ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE` (если колонки нет), `DELETE FROM tasks` (решение 7б), таблицы `users(id, email UNIQUE, password_hash, created_at)`, `sessions(token UNIQUE, user_id, expires_at)`, индексы. — `db.js`
2. `auth.js`: scrypt-хэш (`node:crypto`, соль 16 байт), регистрация (email → lowercase, проверка формата), логин (constant-time сверка), создание сессии (32 байта hex, 30 дней), разбор `Cookie`, установка/сброс cookie (`httpOnly; SameSite=Lax; Secure`). — `auth.js`
3. `server.js`: маршруты `register/login/me/logout`; во всех `/api/tasks*` — чтение сессии, 401 без неё, фильтр `WHERE user_id = ?`; в `POST` — подстановка `user_id`. — `server.js`
4. Фронт: `useAuth.js` (`me/login/register/logout`, состояние), экраны `LoginForm`/`RegisterForm`, `App.vue` — рендер по состоянию сессии, шапка с email и «Выйти». — `useAuth.js`, `LoginForm.vue`, `RegisterForm.vue`, `App.vue`
5. Проверка локально по чек-листу, затем `./deploy.sh` и проверка на бою. — `deploy.sh` (не меняется)

## Риски / edge cases
- Дубликат email → 409 с понятным сообщением; email приводится к lowercase перед сравнением
- Сверка пароля — constant-time (`crypto.timingSafeEqual`) против timing-атак
- Битые/просроченные сессии — `expires_at` проверяется на каждом запросе, просроченные чистятся лениво
- `user_id` после `ALTER` nullable — все новые записи всегда с владельцем; старые удалены миграцией
- Cookie `Secure` за nginx-proxy (TLS терминируется на прокси) — проверить на бою; локально по http Secure-флаг не мешает dev через localhost
- Ошибка миграции при старте не должна молча ломать API — процесс падает с понятным логом (deploy.sh это покажет)

## Как тестировать
- Локально: `npm run dev` (backend :4000, frontend :3000); curl-сценарии из Acceptance criteria (register → cookie → POST/GET tasks → второй пользователь → PATCH чужого → 404 → logout → 401)
- Бой: `./deploy.sh`, затем на `https://big-vibe.work.gd`: регистрация двух пользователей в обычном окне и в инкогнито, проверка изоляции списков, logout, перезагрузка страницы (сессия переживает)

## Ограничения проекта
- Backend без npm-зависимостей (`node:sqlite`, `node:http`), Node ≥ 22.12
- Локально docker не запускать — только нативный Node (backend :4000, frontend :3000)
- Деплой на бой только через `./deploy.sh`; БД на бою — volume `todo-data`
- `tasks/` не в .gitignore — ТЗ версионятся с кодом

## Технические решения
- Пароли — scrypt из `node:crypto` (соль + timingSafeEqual): остаёмся zero-dep
- Сессии — httpOnly cookie + таблица `sessions` в SQLite, без JWT: мгновенный logout (DELETE строки), управляемый срок жизни (30 дней), защита от XSS-кражи токена, нет новых зависимостей
- Cookie: `SameSite=Lax; Secure` (на бою), httpOnly, 30 дней
- Токен сессии — 32 случайных байта в hex (`crypto.randomBytes`)
- Email — идентификатор, lowercase + UNIQUE; уникальность проверяется в БД (гонки исключены)
- Валидация: email ≤ 254 символов по формату, пароль 8–100 символов
- Фронт без vue-router: переключение экранов по состоянию сессии (SPA из одного экрана, роутер избыточен)
- Миграция идемпотентна (проверка `pragma table_info`), выполняется при старте backend
- Rate limit на вход/регистрацию — отложен (см. Открытые вопросы)

## Открытые вопросы
- Защита от перебора паролей (rate limit) отложена на отдельную задачу — текущий риск низкий (персональный сервис)
- Восстановление пароля по email не делается (нужен почтовый сервис) — потерянный пароль = потерянный аккаунт
