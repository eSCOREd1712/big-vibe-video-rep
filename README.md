# Todo List · Vue

Небольшой todo-лист на Vue 3 + Vite + Tailwind CSS (v4). Задачи хранятся в `localStorage`.

## Запуск

```bash
npm install
npm run dev      # http://localhost:3001
```

Сборка и предпросмотр:

```bash
npm run build    # dist/
npm run preview  # http://localhost:3001
```

Требуется Node.js `^20.19.0` или `>=22.12.0`.

## Возможности

- добавление задач (Enter или кнопка «Добавить»);
- круглая галочка «выполнено» и зачёркивание текста;
- фильтры «Все / Активные / Выполненные» со счётчиками;
- редактирование: двойной клик по тексту, `Enter` — сохранить, `Esc` — отмена;
- удаление одной задачи и массовое «Удалить выполненные»;
- сохранение списка в `localStorage`, HMR без сброса состояния;
- тёмная тема, шрифт Inter, адаптивная вёрстка.

## Структура

```
index.html                  точка входа (только <div id="app">)
vite.config.js              плагины Vue + Tailwind, алиас @, порт 3001
src/main.js                 createApp + глобальные стили
src/App.vue                 шапка, список, пустые состояния
src/style.css               Tailwind + тема + анимации (чекбокс, появление)
src/composables/useTasks.js состояние, фильтр, счётчики, localStorage
src/utils/plural.js         русские склонения («задача / задачи / задач»)
src/components/
  TaskForm.vue              поле ввода + кнопка
  FilterBar.vue             фильтры со счётчиками + «удалить выполненные»
  TaskItem.vue              задача: чекбокс, правка, удаление
```

## Самые дешёвые модели OpenRouter

Скрипт `tools/openrouter-cheapest.mjs` собирает тарифы OpenRouter, учитывает
скидки площадок (`pricing.discount`) и ступенчатые тарифы (`pricing.overrides`),
считает смешанную цену за 1M токенов и складывает ранкинг от дешёвых к дорогим:

```bash
npm run cheap                       # топ-25 в консоль + обновить файлы
node tools/openrouter-cheapest.mjs --limit 0       # весь список
node tools/openrouter-cheapest.mjs --pi-only --tools --min-context 200000
node tools/openrouter-cheapest.mjs --offline       # без сети, из сохранённого ранкинга
node tools/openrouter-cheapest.mjs --refresh       # форс-обновление тарифов
```

Результаты (сохраняются и переживают новые запросы):

- `tools/out/RANKING.md` — таблица от дешёвого к дорогому;
- `tools/out/openrouter-ranking.json` — тот же ранкинг машинночитаемо;
- `tools/out/.endpoints-cache.json` — кэш тарифов площадок (TTL 6 ч, в git не хранится).

В pi это доступно двумя способами:

- **skill** `openrouter-cheapest` — модель сама запускает скрипт, когда спрашивают
  про дешёвые модели и стоимость токенов;
- **расширение** `cheapest-model` — команда `/cheap [N]` открывает выбор из топ-N
  самых дешёвых и переключает pi; `/cheap-refresh` пересобирает ранкинг; при старте
  сессии в статусе появляется подсказка «дешевле есть: …».

Расширение и skill лежат в `.pi/extensions` и `.pi/skills`. Чтобы они грузились
без доверия к проекту, создай симлинки в каталоге агента:

```bash
npm run cheap:link
```

Профиль расчёта по умолчанию — 75% входных и 25% выходных токенов, кэш 0%.
Другие профили: `--input-share` и `--cache-hit`. Переменная `OPENROUTER_API_KEY`
не обязательна, но повышает лимиты запросов.

## Заметки

- Tailwind подключён через `@tailwindcss/vite`; конфиг не нужен, тема задаётся в `src/style.css` через `@theme`.
- `server: { host: true }` — dev-сервер доступен по IP в локальной сети, HMR подставляет адрес автоматически.
