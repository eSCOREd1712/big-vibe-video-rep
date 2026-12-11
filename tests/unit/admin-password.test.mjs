import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dir = mkdtempSync(join(tmpdir(), 'bvv-pw-'));
const dbPath = join(dir, 'old.db');
process.env.DB_PATH = dbPath;

// Старая схема (после ТЗ 02, до ТЗ 04): есть name/is_admin, нет password_changed_by_admin
// и revoked_sessions. Миграция 04 должна добавить колонку, НЕ трогая данные.
{
  const old = new DatabaseSync(dbPath);
  old.exec(`
    CREATE TABLE users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      email         TEXT    NOT NULL UNIQUE,
      password_hash TEXT    NOT NULL,
      name          TEXT,
      is_admin      INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1)),
      created_at    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE sessions (
      token      TEXT    NOT NULL UNIQUE,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT    NOT NULL,
      created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
    CREATE TABLE tasks (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      text       TEXT    NOT NULL,
      done       INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
      user_id    INTEGER REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    );
  `);
  old.prepare("INSERT INTO users (email, password_hash, name, is_admin) VALUES (?, ?, ?, 1)").run(
    'old@test.ru',
    'scrypt:ab:cd',
    'Старый админ',
  );
  old.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    't1',
    1,
    '2999-01-01T00:00:00Z',
  );
  old.prepare('INSERT INTO tasks (text, user_id, done) VALUES (?, ?, 1)').run('старая задача', 1);
  old.close();
}

// Подключаемся к той же БД — db.js выполнит миграцию при импорте.
const { db, usersRepo, sessionsRepo, revokedSessionsRepo } = await import(
  '../../apps/backend/src/db.js'
);

const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);

describe('миграция 04: password_changed_by_admin', () => {
  test('добавляет колонку password_changed_by_admin', () => {
    expect(cols).toContain('password_changed_by_admin');
  });

  test('пользователи, сессии и задачи сохранены (без чистого старта)', () => {
    expect(usersRepo.count()).toBe(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n).toBe(1);
    expect(db.prepare('SELECT COUNT(*) AS n FROM tasks').get().n).toBe(1);

    const user = usersRepo.byEmail('old@test.ru');
    expect(user.name).toBe('Старый админ');
    expect(user.is_admin).toBeTruthy(); // byEmail возвращает сырую строку БД
  });

  test('флаг у существующих пользователей по умолчанию 0 (уведомление не показывается)', () => {
    expect(usersRepo.byEmail('old@test.ru').password_changed_by_admin).toBe(0);
  });
});

describe('revoked_sessions (ТЗ 04)', () => {
  test('таблица создана, add/reason/purgeOlderThan работают', () => {
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    expect(tables).toContain('revoked_sessions');

    expect(revokedSessionsRepo.reason('tok-a')).toBeNull();
    revokedSessionsRepo.add(['tok-a', 'tok-b'], 'password_changed_by_admin');
    revokedSessionsRepo.add(['tok-a'], 'password_changed_by_admin'); // повтор игнорируется
    expect(revokedSessionsRepo.reason('tok-a')).toBe('password_changed_by_admin');
    expect(revokedSessionsRepo.reason('tok-b')).toBe('password_changed_by_admin');
    expect(revokedSessionsRepo.reason('tok-c')).toBeNull();

    // свежие записи старше 30 дней не считаются — чистка их не трогает
    revokedSessionsRepo.purgeOlderThan(30);
    expect(revokedSessionsRepo.reason('tok-a')).toBe('password_changed_by_admin');

    // а запись месяц с лишним назад — удаляется
    db.prepare("UPDATE revoked_sessions SET created_at = '2020-01-01T00:00:00Z'").run();
    revokedSessionsRepo.purgeOlderThan(30);
    expect(revokedSessionsRepo.reason('tok-a')).toBeNull();
    expect(revokedSessionsRepo.reason('tok-b')).toBeNull();
  });
});

describe('usersRepo.setPassword / sessionsRepo.listTokens (ТЗ 04)', () => {
  test('setPassword обновляет хэш и флаг changedByAdmin', () => {
    usersRepo.setPassword(1, 'scrypt:ef:01', { changedByAdmin: true });
    expect(usersRepo.byEmail('old@test.ru').password_changed_by_admin).toBe(1);

    // самостоятельная смена — флаг снимается
    usersRepo.setPassword(1, 'scrypt:ab:02', { changedByAdmin: false });
    expect(usersRepo.byEmail('old@test.ru').password_changed_by_admin).toBe(0);
  });

  test('listTokens возвращает токены сессий пользователя', () => {
    expect(sessionsRepo.listTokens(1)).toEqual(['t1']);
    expect(sessionsRepo.listTokens(999)).toEqual([]);
  });
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});
