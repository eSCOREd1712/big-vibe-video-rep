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

db.exec(`
  CREATE TABLE IF NOT EXISTS tasks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    text       TEXT    NOT NULL,
    done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  );
`);

/** Строка из БД -> объект задачи для API. */
function toTask(row) {
  return { id: row.id, text: row.text, done: !!row.done, createdAt: row.created_at };
}

export const tasksRepo = {
  list() {
    return db.prepare('SELECT id, text, done, created_at FROM tasks ORDER BY id DESC').all().map(toTask);
  },

  get(id) {
    const row = db.prepare('SELECT id, text, done, created_at FROM tasks WHERE id = ?').get(id);
    return row ? toTask(row) : null;
  },

  create(text) {
    const row = db
      .prepare('INSERT INTO tasks (text) VALUES (?) RETURNING id, text, done, created_at')
      .get(text);
    return toTask(row);
  },

  update(id, { text, done }) {
    const current = this.get(id);
    if (!current) return null;
    const nextText = text === undefined ? current.text : text;
    const nextDone = done === undefined ? current.done : done;
    const row = db
      .prepare('UPDATE tasks SET text = ?, done = ? WHERE id = ? RETURNING id, text, done, created_at')
      .get(nextText, nextDone ? 1 : 0, id);
    return toTask(row);
  },

  remove(id) {
    return db.prepare('DELETE FROM tasks WHERE id = ?').run(id).changes > 0;
  },

  removeDone() {
    return db.prepare('DELETE FROM tasks WHERE done = 1').run().changes;
  },
};
