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

Скрипт `tools/openrouter-cheapest.mjs` берёт **Model Rankings** OpenRouter
(реально используемые модели, по токенам за 7 дней), среди топовых моделей считает
тарифы со скидками площадок (`pricing.discount`) и ступенями (`pricing.overrides`)
и сортирует их от самой дешёвой к самой дорогой:

```bash
npm run cheap                                      # топ-30 по рейтингу, дешёвые сверху
node tools/openrouter-cheapest.mjs --popular-top 50
node tools/openrouter-cheapest.mjs --popular-metric requests
node tools/openrouter-cheapest.mjs --popular-top 0 --limit 0   # весь каталог по цене
node tools/openrouter-cheapest.mjs --pi-only --tools --min-context 200000
node tools/openrouter-cheapest.mjs --offline       # без сети, из сохранённого ранкинга
node tools/openrouter-cheapest.mjs --refresh       # форс-обновление тарифов и рейтинга
```

Колонка `РАНГ` — место модели в Model Rankings OpenRouter, `СМЕШ.` — смешанная цена
за 1M токенов (вход/выход со скидкой); ступени `pricing.overrides` — в JSON.

### Гарантировать ли скидочную площадку?

Нет: по одному model ID OpenRouter **сам** выбирает провайдера (default routing —
эффективная цена + скорость + задержка + надёжность), поэтому дешёвый эндпоинт
может не достаться. Скрипт показывает, кто именно дешевле (`pricing.providerTag`,
например `relace/fp4`), а закрепить площадку можно так:

```bash
# сгенерировать overlay: provider.order = самая дешёвая площадка каждой модели
node tools/openrouter-cheapest.mjs --emit-pi-overlay
# вмерджить в .pi/agent/models.json (бэкап: models.json.bak)
node tools/openrouter-cheapest.mjs --emit-pi-overlay --pi-apply
```

Подробная пошаговая инструкция (выбор модели + площадки, проверка кто ответил):
[`docs/pi-model-and-provider.md`](docs/pi-model-and-provider.md).

Overlay кладёт в `modelOverrides.<id>.samplingParams`:
`{"provider":{"order":["relace/fp4"],"allow_fallbacks":true}}`. Проверено, что pi
пробрасывает это поле в тело запроса. Альтернативы без pi: суффикс `:floor`
(сортировка по цене) или `provider` вручную: `{ "sort": "price" }`,
`{ "only": ["relace/fp4"] }`, `{ "allow_fallbacks": false }`, `{ "max_price": {...} }`.

Результаты (сохраняются и переживают новые запросы):

- `tools/out/RANKING.md` — топ по рейтингу, от дешёвого к дорогому;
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
