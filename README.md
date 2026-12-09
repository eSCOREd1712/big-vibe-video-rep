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

## Заметки

- Tailwind подключён через `@tailwindcss/vite`; конфиг не нужен, тема задаётся в `src/style.css` через `@theme`.
- `server: { host: true }` — dev-сервер доступен по IP в локальной сети, HMR подставляет адрес автоматически.
