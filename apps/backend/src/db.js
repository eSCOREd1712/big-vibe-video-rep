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
    name          TEXT,
    is_admin      INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
    password_changed_by_admin INTEGER NOT NULL DEFAULT 0 CHECK (password_changed_by_admin IN (0, 1)),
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

  -- ТЗ 04: отозванные токены с причиной — отличить «сессию убил админ»
  -- от обычного истечения сессии.
  CREATE TABLE IF NOT EXISTS revoked_sessions (
    token      TEXT    PRIMARY KEY,
    reason     TEXT    NOT NULL,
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

  // ТЗ 02-admin: роль и отображаемое имя пользователя. Добавление is_admin
  // означает старую базу -> «чистый старт»: удаляем всех пользователей
  // (каскад уносит их сессии и задачи), первый новый станет администратором.
  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!userCols.includes('is_admin')) {
    db.exec("ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1));");
    db.exec('ALTER TABLE users ADD COLUMN name TEXT;');
    const removed = db.prepare('DELETE FROM users').run().changes;
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('users', 'sessions', 'tasks');");
    console.log(`[db] миграция 02-admin: удалено пользователей: ${removed} (чистый старт)`);
  } else if (!userCols.includes('name')) {
    db.exec('ALTER TABLE users ADD COLUMN name TEXT;');
  }

  // ТЗ 04-admin-password: флаг «пароль изменён администратором».
  // В отличие от миграции 02-admin пользователей НЕ удаляем — только добавляем колонку.
  if (!userCols.includes('password_changed_by_admin')) {
    db.exec('ALTER TABLE users ADD COLUMN password_changed_by_admin INTEGER NOT NULL DEFAULT 0;');
  }
}

migrate();

/**
 * Выполнить fn в транзакции BEGIN IMMEDIATE.
 * Нужна регистрации: проверка «первый пользователь» и вставка должны быть
 * атомарными, иначе два одновременных запроса оба станут администраторами.
 */
export function transaction(fn) {
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn();
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  }
}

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

/** Строка users из БД -> объект пользователя для API. */
function toUser(row) {
  return {
    id: row.id,
    email: row.email,
    name: row.name ?? null,
    is_admin: !!row.is_admin,
    password_changed_by_admin: !!row.password_changed_by_admin,
  };
}

const USER_COLUMNS = 'id, email, name, is_admin, password_changed_by_admin';

export const usersRepo = {
  byEmail(email) {
    return db
      .prepare(
        'SELECT id, email, password_hash, name, is_admin, password_changed_by_admin FROM users WHERE email = ?',
      )
      .get(email) || null;
  },

  /** Пользователь с хэшем (для смены пароля, ТЗ 03). */
  byIdWithHash(id) {
    return db
      .prepare('SELECT id, email, password_hash, name, is_admin FROM users WHERE id = ?')
      .get(id) || null;
  },

  /**
   * Записать хэш пароля. changedByAdmin (ТЗ 04): админ сменил пароль —
   * ставим флаг уведомления; самостоятельная смена — флаг снимается.
   */
  setPassword(id, passwordHash, { changedByAdmin = false } = {}) {
    db.prepare('UPDATE users SET password_hash = ?, password_changed_by_admin = ? WHERE id = ?').run(
      passwordHash,
      changedByAdmin ? 1 : 0,
      id,
    );
  },

  byId(id) {
    const row = db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id);
    return row ? toUser(row) : null;
  },

  count() {
    return db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  },

  create(email, passwordHash, isAdmin = false) {
    const row = db
      .prepare(`INSERT INTO users (email, password_hash, is_admin) VALUES (?, ?, ?) RETURNING ${USER_COLUMNS}`)
      .get(email, passwordHash, isAdmin ? 1 : 0);
    return toUser(row);
  },

  /** Все пользователи с количеством их задач (LEFT JOIN, без N+1). */
  list() {
    return db
      .prepare(
        `SELECT u.id, u.email, u.name, u.is_admin, u.created_at, COUNT(t.id) AS tasks_count
         FROM users u
         LEFT JOIN tasks t ON t.user_id = u.id
         GROUP BY u.id
         ORDER BY u.id`,
      )
      .all()
      .map((row) => ({
        id: row.id,
        email: row.email,
        name: row.name ?? null,
        is_admin: !!row.is_admin,
        createdAt: row.created_at,
        tasksCount: row.tasks_count,
      }));
  },

  /** Сменить имя; null — сброс (в UI показывается email). Возвращает обновлённого пользователя. */
  setName(id, name) {
    const row = db
      .prepare(`UPDATE users SET name = ? WHERE id = ? RETURNING ${USER_COLUMNS}`)
      .get(name, id);
    return row ? toUser(row) : null;
  },

  /** Удалить пользователя; его сессии и задачи уходят каскадом (ON DELETE CASCADE). */
  remove(id) {
    return db.prepare('DELETE FROM users WHERE id = ?').run(id).changes > 0;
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

  /** Удалить все сессии пользователя, кроме указанной (смена пароля, ТЗ 03). */
  removeOthers(userId, keepToken) {
    return db
      .prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?')
      .run(userId, keepToken).changes;
  },

  /** Ленивая чистка просроченных сессий. */
  purgeExpired() {
    db.prepare("DELETE FROM sessions WHERE expires_at <= strftime('%Y-%m-%dT%H:%M:%fZ','now')").run();
  },

  /** Все токены сессий пользователя (ТЗ 04: перенос в revoked_sessions). */
  listTokens(userId) {
    return db
      .prepare('SELECT token FROM sessions WHERE user_id = ?')
      .all(userId)
      .map((row) => row.token);
  },

  /** Удалить ВСЕ сессии пользователя (ТЗ 04: смена пароля админом). */
  removeAll(userId) {
    return db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId).changes;
  },
};

// ---------- отозванные сессии (ТЗ 04) ----------

export const revokedSessionsRepo = {
  /** Запомнить токены с причиной отзыва (повторы игнорируются). */
  add(tokens, reason) {
    const stmt = db.prepare('INSERT OR IGNORE INTO revoked_sessions (token, reason) VALUES (?, ?)');
    for (const token of tokens) stmt.run(token, reason);
  },

  /** Причина отзыва токена или null (токен не отозван). */
  reason(token) {
    const row = db.prepare('SELECT reason FROM revoked_sessions WHERE token = ?').get(token);
    return row ? row.reason : null;
  },

  /** Отозванные токены копятся — чистим старьё (вызывается при логине). */
  purgeOlderThan(days) {
    db.prepare(
      "DELETE FROM revoked_sessions WHERE created_at < strftime('%Y-%m-%dT%H:%M:%fZ','now', ?)",
    ).run(`-${Number(days)} days`);
  },
};
