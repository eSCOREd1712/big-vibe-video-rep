import { computed, ref } from 'vue';
import { SESSION_ENDED_BY_ADMIN, useAuth } from './useAuth';

const API = '/api/tasks';

/**
 * Мини-обёртка над fetch: JSON по умолчанию, 204 -> null, понятные ошибки.
 */
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
    } catch {
      /* тело не JSON — оставляем HTTP-статус */
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

/**
 * Состояние todo-листа: задачи приходят с backend (/api/tasks),
 * на сервере хранятся в SQLite — только задачи текущего пользователя.
 * Загрузка возможна только при активной сессии (см. useAuth).
 */
export function useTasks() {
  const tasks = ref([]);
  const filter = ref('all');
  const loading = ref(true);
  const error = ref(null);

  const { endSession } = useAuth();

  /**
   * Ошибка API: 401 — сессии больше нет (например, пароль сменил админ),
   * переводим на форму входа вместо баннера «не удалось загрузить» (ТЗ 04).
   */
  function fail(err, prefix) {
    if (err?.status === 401) {
      endSession(err.code === 'password_changed_by_admin' ? SESSION_ENDED_BY_ADMIN : null);
      return;
    }
    error.value = `${prefix}: ${err.message}`;
  }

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

  async function refresh() {
    error.value = null;
    try {
      tasks.value = await api(API);
    } catch (err) {
      fail(err, 'Не удалось загрузить задачи');
    } finally {
      loading.value = false;
    }
  }

  /** Сбросить локальное состояние (при logout — на экране уже другой пользователь). */
  function reset() {
    tasks.value = [];
    filter.value = 'all';
    error.value = null;
    loading.value = true;
  }

  async function addTask(text) {
    const value = text.trim();
    if (!value) return;
    error.value = null;
    try {
      tasks.value.unshift(await api(API, { method: 'POST', body: { text: value } }));
    } catch (err) {
      fail(err, 'Не удалось добавить задачу');
    }
  }

  async function updateTask(task, patch) {
    error.value = null;
    try {
      const updated = await api(`${API}/${task.id}`, { method: 'PATCH', body: patch });
      Object.assign(task, updated);
    } catch (err) {
      if (err?.status === 401) return fail(err, 'Не удалось обновить задачу');
      error.value = `Не удалось обновить задачу: ${err.message}`;
      await refresh(); // возвращаем серверное состояние
    }
  }

  async function removeTask(task) {
    error.value = null;
    try {
      await api(`${API}/${task.id}`, { method: 'DELETE' });
      tasks.value = tasks.value.filter((t) => t.id !== task.id);
    } catch (err) {
      fail(err, 'Не удалось удалить задачу');
    }
  }

  async function clearDone() {
    error.value = null;
    try {
      await api(`${API}?done=true`, { method: 'DELETE' });
      tasks.value = tasks.value.filter((t) => !t.done);
    } catch (err) {
      fail(err, 'Не удалось удалить выполненные');
    }
  }

  return {
    tasks,
    filter,
    filters,
    counts,
    loading,
    error,
    activeCount,
    doneCount,
    visibleTasks,
    refresh,
    reset,
    addTask,
    updateTask,
    removeTask,
    clearDone,
  };
}
