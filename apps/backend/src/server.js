import { createServer } from 'node:http';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tasksRepo } from './db.js';
import { serveStatic } from './static.js';

const PORT = Number(process.env.PORT) || 4000;
const HOST = process.env.HOST || '0.0.0.0';

// В docker фронтенд лежит рядом с backend (COPY dist ./dist от WORKDIR /app);
// локально раздачу статики в dev берёт на себя Vite, и dist может отсутствовать.
const DIST = process.env.DIST_DIR || fileURLToPath(new URL('../dist', import.meta.url));
const HAS_DIST = existsSync(DIST);

// ---------- утилиты ----------

function send(res, status, data) {
  const body = data === undefined ? '' : JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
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

// ---------- роутер /api ----------

async function handleApi(req, res, pathname) {
  const method = req.method;

  if (method === 'GET' && pathname === '/api/health') {
    return send(res, 200, { ok: true });
  }

  if (pathname === '/api/tasks') {
    if (method === 'GET') return send(res, 200, tasksRepo.list());

    if (method === 'POST') {
      const body = await readBody(req);
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) return send(res, 400, { error: 'поле text обязательно и не может быть пустым' });
      if (text.length > 500) return send(res, 400, { error: 'текст задачи длиннее 500 символов' });
      return send(res, 201, tasksRepo.create(text));
    }

    if (method === 'DELETE') {
      const url = new URL(req.url, 'http://x');
      if (url.searchParams.get('done') === 'true') {
        const removed = tasksRepo.removeDone();
        return send(res, 200, { removed });
      }
      return send(res, 400, { error: 'поддерживается только DELETE /api/tasks?done=true' });
    }
  }

  const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
  if (taskMatch) {
    const id = Number(taskMatch[1]);

    if (method === 'GET') {
      const task = tasksRepo.get(id);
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
      const task = tasksRepo.update(id, patch);
      return task ? send(res, 200, task) : send(res, 404, { error: 'задача не найдена' });
    }

    if (method === 'DELETE') {
      return tasksRepo.remove(id)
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
    if (pathname.startsWith('/api/')) {
      await handleApi(req, res, pathname);
      return;
    }

    if (HAS_DIST) {
      serveStatic(DIST, req.url, res);
      return;
    }

    send(res, 200, {
      name: 'big-vibe-video API',
      hint: 'dist не собран — API работает, статику в dev раздаёт Vite',
      endpoints: ['GET /api/health', 'GET|POST /api/tasks', 'GET|PATCH|DELETE /api/tasks/:id', 'DELETE /api/tasks?done=true'],
    });
  } catch (err) {
    const message = err.message || 'internal error';
    const status = message.includes('invalid json') || message.includes('payload too large') ? 400 : 500;
    if (status === 500) console.error(`[api] ${method} ${pathname}:`, err);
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
