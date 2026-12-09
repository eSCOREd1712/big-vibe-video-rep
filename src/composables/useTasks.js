import { computed, ref, watch } from 'vue';

const STORAGE_KEY = 'todo-list-v1';

function load() {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((t) => t && typeof t.text === 'string') : [];
  } catch {
    return [];
  }
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random());
}

/**
 * Состояние todo-листа: сами задачи, фильтр и производные счётчики.
 * Хранится в localStorage, поэтому переживает перезагрузку и HMR-обновления.
 */
export function useTasks() {
  const tasks = ref(load());
  const filter = ref('all');

  const filters = [
    { id: 'all', label: 'Все' },
    { id: 'active', label: 'Активные' },
    { id: 'done', label: 'Выполненные' },
  ];

  const activeCount = computed(() => tasks.value.filter((t) => !t.done).length);
  const doneCount = computed(() => tasks.value.length - activeCount.value);

  const counts = computed(() => ({
    all: tasks.value.length,
    active: activeCount.value,
    done: doneCount.value,
  }));

  const visibleTasks = computed(() => {
    if (filter.value === 'done') return tasks.value.filter((t) => t.done);
    if (filter.value === 'active') return tasks.value.filter((t) => !t.done);
    return tasks.value;
  });

  function addTask(text) {
    const value = text.trim();
    if (!value) return;
    tasks.value.push({ id: uid(), text: value, done: false });
  }

  function removeTask(task) {
    tasks.value = tasks.value.filter((t) => t.id !== task.id);
  }

  function clearDone() {
    if (!doneCount.value) return;
    tasks.value = tasks.value.filter((t) => !t.done);
  }

  // Персистентность: любое изменение (добавление, отметка, правка, удаление).
  watch(
    tasks,
    (value) => localStorage.setItem(STORAGE_KEY, JSON.stringify(value)),
    { deep: true },
  );

  return { tasks, filter, filters, activeCount, doneCount, counts, visibleTasks, addTask, removeTask, clearDone };
}
