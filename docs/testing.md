# Тестирование в big-vibe-video

Стек: **Jest 30** (без Babel — нативный ESM через `--experimental-vm-modules`).

## Как запускать

Из корня проекта:

```bash
npm test              # все тесты (unit + e2e) — запускать после каждого функционала
npm run test:unit     # только unit-тесты (быстро, без сети)
npm run test:e2e      # только e2e (поднимают свой backend на :4100)
```

Флаги Jest работают как обычно: `npm test -- tests/e2e/api.e2e.test.mjs` (один файл),
`npm test -- -t "logout"` (по имени теста), `--watch` для разработки.

## Принцип: что где лежит

```
tests/
  unit/    быстрые тесты чистых модулей (без сети и БД в явном виде)
  e2e/     тесты через HTTP API (реальный backend, временная SQLite)
  e2e/helpers.mjs   запуск тестового backend + fetch-клиент с cookie-jar
```

- **Unit-тесты** (`tests/unit/*.test.mjs`) — проверяют функции изолированно:
  чистые утилиты фронтенда, валидация и хэширование паролей и т.п. Если модуль
  импортирует `db.js` — в тесте задай `process.env.DB_PATH` на временную папку
  **до** динамического импорта (см. `tests/unit/auth.test.mjs`).
- **E2E-тесты** (`tests/e2e/*.e2e.test.mjs`) — поднимают **собственный** backend
  через `startBackend()` (порт 4100, временная БД в tmp, удаляется после),
  дергают реальный HTTP API через `makeClient()`. Клиент хранит cookies, поэтому
  сессии работают между запросами: `userA = backend.makeClient()` — отдельный
  «пользователь». Сервер на :3000/:4000 не трогается — e2e полностью автономны.

## Как создавать новые тесты (принципы)

1. **Тесты описывают сценарии из ТЗ.** Каждый пункт «Сценарии для тестирования»
   из ТЗ задачи (или acceptance criteria) — минимум один тест. Имя теста —
   формулировка сценария по-русски.
2. **Один файл = одна область.** Например `auth`, `tasks` — не сваливай всё в один.
3. **Arrange-Act-Assert.** Готовишь состояние → одно действие → одна проверка
   (или несколько тесно связанных).
4. **E2E проверяет контракты API, а не внутренности**: статус, тело ответа,
   изоляцию между пользователями, cookie-поведение. Через `db.js` напрямую
   в e2e не лезем.
5. **Чистота состояния**: каждый e2e-файл поднимает свой backend с пустой БД
   (`beforeAll` → `startBackend()`, `afterAll` → `stop()`); тесты внутри файла
   могут делиться состоянием, если порядок описан.
6. **Нестабильных тестов быть не должно**: если тест иногда падает — это баг
   теста или кода, чинить, а не ретраить.

## Структура e2e-теста (шаблон)

```js
import { jest } from '@jest/globals';
import { startBackend } from './helpers.mjs';

jest.setTimeout(20_000);

let backend;
let userA;

beforeAll(async () => {
  backend = await startBackend();
  userA = backend.makeClient();
  const reg = await userA('/api/auth/register', {
    method: 'POST',
    body: { email: 'user-a@test.ru', password: 'password123' },
  });
  expect(reg.status).toBe(201);
});

afterAll(async () => { await backend?.stop(); });

test('<сценарий из ТЗ>', async () => {
  const res = await userA('/api/tasks', { method: 'POST', body: { text: 'текст' } });
  expect(res.status).toBe(201);
});
```

## Когда запускать

- После реализации каждого функционала — `npm test` (весь набор должен быть зелёным
  перед сдачей работы; см. скилл `task-solver`).
- Перед деплоем на бой — `npm test` обязателен.
- При рефакторинге — unit-тесты (`npm run test:unit`) как минимум.

Известные особенности:
- `node:sqlite` и VM Modules в Node 26 пишут warning «experimental» — это нормально.
- E2E занимает ~10 секунд (поднимаются реальные серверы) — это ожидаемо.
