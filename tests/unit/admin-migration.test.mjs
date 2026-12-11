import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = mkdtempSync(join(tmpdir(), 'bvv-mig-'));
const dbPath = join(dir, 'old.db');
process.env.DB_PATH = dbPath;

// Старая схема (до ТЗ 02): без name/is_admin
{
  const old = new DatabaseSync(dbPath);
  old.exec(`
    CREATE TABLE users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      email         TEXT    NOT NULL UNIQUE,
      password_hash TEXT    NOT NULL,
      created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE sessions (
      token      TEXT    NOT NULL UNIQUE,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT    NOT NULL
    );
    CREATE TABLE tasks (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      text       TEXT    NOT NULL,
      done       INTEGER NOT NULL DEFAULT 0,
      user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  old.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run('old@test.ru', 'hash');
  old.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run('t1', 1, '2999-01-01T00:00:00Z');
  old.prepare('INSERT INTO tasks (text, user_id) VALUES (?, ?)').run('старая задача', 1);
  old.close();
}

// Подключаемся к той же БД — db.js выполнит миграцию при импорте.
const { db, usersRepo } = await import('../../apps/backend/src/db.js');

const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);

describe('миграция 02-admin: чистый старт', () => {
  test('добавляет name/is_admin', () => {
    expect(cols).toContain('name');
    expect(cols).toContain('is_admin');
  });

  test('удаляет всех старых пользователей, их сессии и задачи', () => {
    expect(usersRepo.count()).toBe(0);
    const sessions = db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n;
    const tasks = db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n;
    expect(sessions).toBe(0);
    expect(tasks).toBe(0);
  });

  test('новая регистрация становится админом', async () => {
    const { register } = await import('../../apps/backend/src/auth.js');
    const { user } = register('first@test.ru', 'password123');
    expect(user.is_admin).toBe(true);
  });
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});