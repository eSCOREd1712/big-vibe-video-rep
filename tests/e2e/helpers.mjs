import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const BACKEND_DIR = new URL('../../apps/backend/', import.meta.url).pathname;

/**
 * Запуск backend на тестовом порту с временной БД.
 * Возвращает { port, baseUrl, request, stop }.
 */
export async function startBackend({ port = 4100 } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'bvv-test-'));
  const dbPath = join(dataDir, 'test.db');
  const proc = spawn('node', ['src/server.js'], {
    cwd: BACKEND_DIR,
    env: { ...process.env, PORT: String(port), DB_PATH: dbPath, HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));

  const baseUrl = `http://127.0.0.1:${port}`;

  // ждём /api/health (до 10 сек)
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) break;
    } catch {
      /* ещё не поднялся */
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  /** fetch с JSON по умолчанию и сохранёнными cookies. */
  function makeClient() {
    const jar = new Map();
    return async function request(path, { method = 'GET', body, headers = {} } = {}) {
      const cookie = jar.size ? [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ') : undefined;
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      for (const raw of res.headers.getSetCookie?.() ?? []) {
        const [pair] = raw.split(';');
        const idx = pair.indexOf('=');
        if (idx === -1) continue;
        const name = pair.slice(0, idx).trim();
        const value = pair.slice(idx + 1).trim();
        if (value === '' ) jar.delete(name);
        else jar.set(name, value);
      }
      let data = null;
      const text = await res.text();
      if (text) {
        try { data = JSON.parse(text); } catch { data = text; }
      }
      return { status: res.status, data, headers: res.headers };
    };
  }

  return {
    port,
    baseUrl,
    makeClient,
    getLog: () => log,
    async stop() {
      proc.kill('SIGTERM');
      await new Promise((resolve) => {
        proc.on('exit', resolve);
        setTimeout(() => { proc.kill('SIGKILL'); resolve(); }, 3000).unref();
      });
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
