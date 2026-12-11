import { ref } from 'vue';

/**
 * Состояние сессии и работа с /api/auth/*.
 * Cookie ставится сервером (httpOnly), фронт им не управляет.
 */
const user = ref(null);
const ready = ref(false); // false, пока не проверили сессию через /me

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
      /* не JSON — оставляем HTTP-статус */
    }
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return res.status === 204 ? null : res.json();
}

/** Проверить сессию при старте приложения. */
async function init() {
  try {
    const data = await api('/api/auth/me');
    user.value = data.user;
  } catch {
    user.value = null;
  } finally {
    ready.value = true;
  }
}

async function login(email, password) {
  const data = await api('/api/auth/login', { method: 'POST', body: { email, password } });
  user.value = data.user;
}

/** Регистрация = логин (автовход сразу после создания аккаунта). */
async function register(email, password) {
  const data = await api('/api/auth/register', { method: 'POST', body: { email, password } });
  user.value = data.user;
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST' });
  user.value = null;
}

/** Смена пароля: прочие сессии убивает сервер. */
async function changePassword(oldPassword, newPassword) {
  await api('/api/auth/password', { method: 'PATCH', body: { oldPassword, newPassword } });
}

/** Перечитать текущего пользователя (например, после смены имени админом). */
async function refresh() {
  if (!user.value) return;
  try {
    const data = await api('/api/auth/me');
    user.value = data.user;
  } catch {
    user.value = null;
    ready.value = false;
  }
}

export function useAuth() {
  return { user, ready, init, login, register, logout, changePassword, refresh };
}
