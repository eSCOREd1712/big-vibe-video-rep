import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * SQLite-база задач. Файл задаётся переменной DB_PATH
 * (по умолчанию ./data/todo.db — в docker это volume).
 */
const DB_PATH = process.env.DB_PATH || new URL('../data/todo.db', import.meta.url).pathname;

mkdirSync(dirname(DB_PATH), { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

// ---------- схема ----------

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT    NOT NULL UNIQUE,
    password_hash TEXT    NOT NULL,
    created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token      TEXT    NOT NULL UNIQUE,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT    NOT NULL,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

  CREATE TABLE IF NOT EXISTS tasks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    text       TEXT    NOT NULL,
    done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);

/**
 * Идемпотентная миграция со времён «общего списка на всех» (ТЗ 01-auth):
 * добавляем tasks.user_id, если колонки ещё нет, и очищаем старые
 * бесхозяйные задачи (решение ТЗ: очистить при миграции).
 */
function migrate() {
  const cols = db.prepare('PRAGMA table_info(tasks)').all().map((c) => c.name);
  if (!cols.includes('user_id')) {
    db.exec('ALTER TABLE tasks ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;');
  }
  const orphaned = db
    .prepare('SELECT COUNT(*) AS n FROM tasks WHERE user_id IS NULL')
    .get().n;
  if (orphaned > 0) {
    db.prepare('DELETE FROM tasks WHERE user_id IS NULL').run();
    console.log(`[db] миграция: удалено старых задач без владельца: ${orphaned}`);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);');
}

migrate();

/** Строка tasks из БД -> объект задачи для API. */
function toTask(row) {
  return { id: row.id, text: row.text, done: !!row.done, createdAt: row.created_at };
}

export const tasksRepo = {
  list(userId) {
    return db
      .prepare('SELECT id, text, done, created_at FROM tasks WHERE user_id = ? ORDER BY id DESC')
      .all(userId)
      .map(toTask);
  },

  get(id, userId) {
    const row = db
      .prepare('SELECT id, text, done, created_at FROM tasks WHERE id = ? AND user_id = ?')
      .get(id, userId);
    return row ? toTask(row) : null;
  },

  create(text, userId) {
    const row = db
      .prepare('INSERT INTO tasks (text, user_id) VALUES (?, ?) RETURNING id, text, done, created_at')
      .get(text, userId);
    return toTask(row);
  },

  update(id, userId, { text, done }) {
    const current = this.get(id, userId);
    if (!current) return null;
    const nextText = text === undefined ? current.text : text;
    const nextDone = done === undefined ? current.done : done;
    const row = db
      .prepare('UPDATE tasks SET text = ?, done = ? WHERE id = ? AND user_id = ? RETURNING id, text, done, created_at')
      .get(nextText, nextDone ? 1 : 0, id, userId);
    return toTask(row);
  },

  remove(id, userId) {
    return db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
  },
};

// ---------- пользователи ----------

export const usersRepo = {
  byEmail(email) {
    return db.prepare('SELECT id, email, password_hash FROM users WHERE email = ?').get(email) || null;
  },

  byId(id) {
    const row = db.prepare('SELECT id, email FROM users WHERE id = ?').get(id);
    return row || null;
  },

  create(email, passwordHash) {
    const row = db
      .prepare('INSERT INTO users (email, password_hash) VALUES (?, ?) RETURNING id, email')
      .get(email, passwordHash);
    return row; // { id, email }
  },
};

// ---------- сессии ----------

export const sessionsRepo = {
  create(token, userId, expiresAt) {
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
      token,
      userId,
      expiresAt,
    );
  },

  /** Активная сессия по токену (просроченные не возвращаются). */
  valid(token) {
    const row = db
      .prepare(
        `SELECT s.user_id AS user_id, s.expires_at AS expires_at
         FROM sessions s WHERE s.token = ?`,
      )
      .get(token);
    if (!row) return null;
    if (new Date(row.expires_at) <= new Date()) return null;
    return { userId: row.user_id };
  },

  remove(token) {
    return db.prepare('DELETE FROM sessions WHERE token = ?').run(token).changes > 0;
  },

  /** Ленивая чистка просроченных сессий. */
  purgeExpired() {
    db.prepare("DELETE FROM sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')").run();
  },
};
