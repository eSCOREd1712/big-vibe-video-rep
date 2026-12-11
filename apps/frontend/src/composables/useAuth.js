import { ref } from 'vue';

/**
 * Состояние сессии и работа с /api/auth/*.
 * Cookie ставится сервером (httpOnly), фронт им не управляет.
 */
const user = ref(null);
const ready = ref(false); // false, пока не проверили сессию через /me

/**
 * Надпись для формы входа: почему сессия закончилась.
 * Не пустая только когда сессию убил админ сменой пароля (ТЗ 04).
 */
const sessionEnded = ref(null);

/** Текст надписи «сессия завершена, пароль изменён администратором» (ТЗ 04). */
export const SESSION_ENDED_BY_ADMIN = 'сессия завершена, пароль изменён администратором';

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    let code = null;
    try {
      const data = await res.json();
      if (data?.error) message = data.error;
      if (data?.code) code = data.code;
    } catch {
      /* не JSON — оставляем HTTP-статус */
    }
    const err = new Error(message);
    err.status = res.status;
    err.code = code;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

/**
 * 401 от API: сессии больше нет. Если она отозвана сменой пароля
 * администратором — на форме входа показываем соответствующую надпись.
 */
function handle401(err) {
  sessionEnded.value =
    err?.status === 401 && err.code === 'password_changed_by_admin' ? SESSION_ENDED_BY_ADMIN : null;
}

/** Принудительно завершить сессию на клиенте (401 от любого API, ТЗ 04). */
function endSession(message = null) {
  user.value = null;
  ready.value = true; // сразу показать форму входа, а не «проверяю сессию…»
  sessionEnded.value = message || null;
}

/** Проверить сессию при старте приложения. */
async function init() {
  try {
    const data = await api('/api/auth/me');
    user.value = data.user;
  } catch (err) {
    handle401(err);
    user.value = null;
  } finally {
    ready.value = true;
  }
}

async function login(email, password) {
  const data = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  user.value = data.user;
  sessionEnded.value = null;
}

/** Регистрация = логин (автовход сразу после создания аккаунта). */
async function register(email, password) {
  const data = await api('/api/auth/register', { method: 'POST', body: { email, password } });
  user.value = data.user;
  sessionEnded.value = null;
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST' });
  user.value = null;
  sessionEnded.value = null; // вышли сами — надпись не нужна
}

/** Смена пароля: прочие сессии убивает сервер. */
async function changePassword(oldPassword, newPassword) {
  await api('/api/auth/password', { method: 'PATCH', body: { oldPassword, newPassword } });
}

/**
 * Смена своего имени (ТЗ 06). Ответ — объект user той же формы, что в /me:
 * присваиваем напрямую, имя сразу обновляется в шапке, кабинете и админ-панели
 * (везде реактивность auth.user). 401 — сессии больше нет: завершаем по общим
 * правилам ТЗ 04 (форма входа, надпись если сессию убил админ сменой пароля).
 */
async function renameName(name) {
  try {
    const data = await api('/api/auth/name', { method: 'PATCH', body: { name } });
    user.value = data.user;
  } catch (err) {
    if (err?.status === 401) {
      endSession(err.code === 'password_changed_by_admin' ? SESSION_ENDED_BY_ADMIN : null);
    }
    throw err;
  }
}

/** Перечитать текущего пользователя (например, после смены имени админом). */
async function refresh() {
  if (!user.value) return;
  try {
    const data = await api('/api/auth/me');
    user.value = data.user;
  } catch (err) {
    handle401(err);
    user.value = null;
    ready.value = true; // не зависаем на «проверяю сессию…»
  }
}

export function useAuth() {
  return {
    user,
    ready,
    sessionEnded,
    init,
    login,
    register,
    logout,
    changePassword,
    renameName,
    refresh,
    endSession,
  };
}
