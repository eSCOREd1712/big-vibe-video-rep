import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { db, tasksRepo } from './db.js';
import { serveStatic } from './static.js';
import {
  AuthError,
  clearSessionCookie,
  currentUser,
  destroySession,
  login,
  register,
  sessionCookie,
  changePassword,
  renameMe,
  revokedSessionReason,
} from './auth.js';
import { listUsers, renameUser, removeUser, setPassword, requireAdmin } from './admin.js';

const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.HOST || '0.0.0.0';

// В docker фронтенд лежит рядом с backend (COPY dist ./dist от WORKDIR /app);
// локально раздачу статики в dev берёт на себя Vite, и dist может отсутствовать.
const DIST = process.env.DIST_DIR || fileURLToPath(new URL('../dist', import.meta.url));
const HAS_DIST = existsSync(DIST);

// ---------- утилиты ----------

function send(res, status, data, extraHeaders = {}) {
  const body = data === undefined ? '' : JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

/**
 * Тело 401-ответа. Если сессия была отозвана из-за смены пароля админом (ТЗ 04),
 * добавляем code — фронт покажет надпись на форме входа.
 */
function unauthorizedBody(req) {
  if (revokedSessionReason(req) === 'password_changed_by_admin') {
    return {
      error: 'сессия завершена, пароль изменён администратором',
      code: 'password_changed_by_admin',
    };
  }
  return { error: 'не авторизован' };
}

function readBody(req) {
  return new Promise((resolvePromise, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error('payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolvePromise({});
      try {
        resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

// ---------- роутер /api/auth ----------

async function handleAuth(req, res, pathname) {
  const method = req.method;

  if (method === 'POST' && pathname === '/api/auth/register') {
    const { email, password } = await readBody(req);
    const { user, session } = register(email, password);
    return send(res, 201, { user }, { 'Set-Cookie': session.header });
  }

  if (method === 'POST' && pathname === '/api/auth/login') {
    const { email, password } = await readBody(req);
    const { user, session } = login(email, password);
    return send(res, 200, { user }, { 'Set-Cookie': session.header });
  }

  if (method === 'GET' && pathname === '/api/auth/me') {
    const user = currentUser(req);
    if (!user) return send(res, 401, unauthorizedBody(req));
    return send(res, 200, {
      user: {
        id: user.id,
        email: user.email,
        name: user.name ?? null,
        is_admin: !!user.is_admin,
        password_changed_by_admin: !!user.password_changed_by_admin,
      },
    });
  }

  if (method === 'POST' && pathname === '/api/auth/logout') {
    destroySession(req);
    return send(res, 204, undefined, { 'Set-Cookie': clearSessionCookie() });
  }

  if (method === 'PATCH' && pathname === '/api/auth/password') {
    const user = currentUser(req);
    if (!user) return send(res, 401, unauthorizedBody(req));
    const { oldPassword, newPassword } = await readBody(req);
    changePassword(user.id, user.token, oldPassword, newPassword);
    return send(res, 200, { ok: true });
  }

  // ТЗ 06: пользователь меняет своё имя. id — только из сессии,
  // cookie не трогаем (сессия живёт дальше).
  if (method === 'PATCH' && pathname === '/api/auth/name') {
    const user = currentUser(req);
    if (!user) return send(res, 401, unauthorizedBody(req));
    const body = await readBody(req);
    return send(res, 200, { user: renameMe(user, body.name) });
  }

  return send(res, 404, { error: 'неизвестный API-маршрут' });
}

// ---------- роутер /api/stats (авторизованный) ----------

function handleStats(req, res, pathname) {
  if (req.method !== 'GET' || pathname !== '/api/stats/me') {
    return send(res, 404, { error: 'неизвестный API-маршрут' });
  }
  const user = currentUser(req);
  if (!user) return send(res, 401, unauthorizedBody(req));
  const doneCount = db
    .prepare('SELECT COUNT(*) AS n FROM tasks WHERE user_id = ? AND done = 1')
    .get(user.id).n;
  return send(res, 200, { username: user.name || user.email, doneCount });
}

// ---------- роутер /api/tasks (только для владельца сессии) ----------

function requireUser(req, res) {
  const user = currentUser(req);
  if (!user) {
    send(res, 401, unauthorizedBody(req));
    return null;
  }
  return user;
}

// ---------- роутер /api/admin/users (только администратор) ----------

async function handleAdmin(req, res, pathname) {
  const method = req.method;
  const user = currentUser(req);

  if (method === 'GET' && pathname === '/api/admin/users') {
    requireAdmin(user);
    return send(res, 200, listUsers(user));
  }

  const match = pathname.match(/^\/api\/admin\/users\/(\d+)$/);
  if (match) {
    const id = Number(match[1]);
    requireAdmin(user);
    if (method === 'PATCH') {
      const body = await readBody(req);
      return send(res, 200, { user: renameUser(user, id, body.name) });
    }
    if (method === 'DELETE') {
      removeUser(user, id);
      return send(res, 204);
    }
  }

  // ТЗ 04: админ задаёт пароль пользователя (или свой — сессия сохранится)
  const pwMatch = pathname.match(/^\/api\/admin\/users\/(\d+)\/password$/);
  if (pwMatch && method === 'PATCH') {
    requireAdmin(user);
    const id = Number(pwMatch[1]);
    const body = await readBody(req);
    setPassword(user, id, body.password, user.token);
    return send(res, 200, { ok: true });
  }

  return send(res, 404, { error: 'неизвестный API-маршрут' });
}

async function handleTasks(req, res, pathname) {
  const user = requireUser(req, res);
  if (!user) return;
  const userId = user.id;
  const method = req.method;

  if (pathname === '/api/tasks') {
    if (method === 'GET') return send(res, 200, tasksRepo.list(userId));

    if (method === 'POST') {
      const body = await readBody(req);
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) return send(res, 400, { error: 'поле text обязательно и не может быть пустым' });
      if (text.length > 500) return send(res, 400, { error: 'текст задачи длиннее 500 символов' });
      return send(res, 201, tasksRepo.create(text, userId));
    }

    if (method === 'DELETE') {
      const url = new URL(req.url, 'http://x');
      if (url.searchParams.get('done') === 'true') {
        const removed = db
          .prepare('DELETE FROM tasks WHERE user_id = ? AND done = 1')
          .run(userId).changes;
        return send(res, 200, { removed });
      }
      return send(res, 400, { error: 'поддерживается только DELETE /api/tasks?done=true' });
    }
  }

  const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
  if (taskMatch) {
    const id = Number(taskMatch[1]);

    if (method === 'GET') {
      const task = tasksRepo.get(id, userId);
      return task ? send(res, 200, task) : send(res, 404, { error: 'задача не найдена' });
    }

    if (method === 'PATCH' || method === 'PUT') {
      const body = await readBody(req);
      const patch = {};
      if (body.text !== undefined) {
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) return send(res, 400, { error: 'text не может быть пустым' });
        if (text.length > 500) return send(res, 400, { error: 'текст задачи длиннее 500 символов' });
        patch.text = text;
      }
      if (body.done !== undefined) patch.done = !!body.done;
      const task = tasksRepo.update(id, userId, patch);
      return task ? send(res, 200, task) : send(res, 404, { error: 'задача не найдена' });
    }

    if (method === 'DELETE') {
      return tasksRepo.remove(id, userId)
        ? send(res, 204)
        : send(res, 404, { error: 'задача не найдена' });
    }
  }

  return send(res, 404, { error: 'неизвестный API-маршрут' });
}

// ---------- сервер ----------

const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://x').pathname;

  try {
    // публичный health-проверка (docker healthcheck, деплой, мониторинг)
    if (pathname === '/api/health') {
      return send(res, 200, { status: 'ok' });
    }

    if (pathname.startsWith('/api/auth/')) {
      await handleAuth(req, res, pathname);
      return;
    }

    if (pathname.startsWith('/api/admin/')) {
      await handleAdmin(req, res, pathname);
      return;
    }

    if (pathname.startsWith('/api/stats/')) {
      handleStats(req, res, pathname);
      return;
    }

    if (pathname.startsWith('/api/')) {
      await handleTasks(req, res, pathname);
      return;
    }

    if (HAS_DIST) {
      serveStatic(DIST, req.url, res);
      return;
    }

    send(res, 200, {
      name: 'big-vibe-video API',
      hint: 'dist не собран — API работает, статику в dev раздаёт Vite',
      endpoints: [
        'POST /api/auth/register|login|logout',
        'GET /api/auth/me',
        'GET|POST /api/tasks',
        'GET|PATCH|DELETE /api/tasks/:id',
        'DELETE /api/tasks?done=true',
        'GET /api/admin/users',
        'PATCH /api/admin/users/:id',
        'PATCH /api/admin/users/:id/password',
        'DELETE /api/admin/users/:id',
        'PATCH /api/auth/password',
        'PATCH /api/auth/name',
        'GET /api/stats/me',
      ],
    });
  } catch (err) {
    if (err instanceof AuthError) {
      const body = { error: err.message };
      // 401 из requireAdmin (админ-маршруты): уточняем причину, если токен отозван
      if (err.status === 401 && pathname.startsWith('/api/admin/') && unauthorizedBody(req).code) {
        body.error = 'сессия завершена, пароль изменён администратором';
        body.code = 'password_changed_by_admin';
      }
      return send(res, err.status, body);
    }
    const message = err.message || 'internal error';
    const status = message.includes('invalid json') || message.includes('payload too large') ? 400 : 500;
    if (status === 500) console.error(`[api] ${req.method} ${pathname}:`, err);
    if (!res.headersSent) send(res, status, { error: message });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`[backend] слушает http://${HOST}:${PORT} (DB: ${process.env.DB_PATH || './data/todo.db'})`);
  console.log(`[backend] статика: ${HAS_DIST ? DIST : 'нет dist — только API'}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log(`\n[backend] ${sig} — останавливаюсь`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
