import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Временная БД, чтобы unit-тесты не трогали локальную todo.db.
process.env.DB_PATH = join(mkdtempSync(join(tmpdir(), 'bvv-unit-')), 'test.db');

const { hashPassword, verifyPassword, validateEmail, validatePassword } = await import(
  '../../apps/backend/src/auth.js'
);

describe('пароли (scrypt)', () => {
  test('хэш не содержит пароль в открытом виде и уникален (соль)', () => {
    const h1 = hashPassword('password123');
    const h2 = hashPassword('password123');
    expect(h1).not.toBe(h2); // разные соли
    expect(h1).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
    expect(h1).not.toContain('password123');
  });

  test('verifyPassword: верный пароль проходит, неверный — нет', () => {
    const hash = hashPassword('password123');
    expect(verifyPassword('password123', hash)).toBe(true);
    expect(verifyPassword('wrong', hash)).toBe(false);
  });

  test('verifyPassword: битый формат хэша не роняет, просто false', () => {
    expect(verifyPassword('x', 'garbage')).toBe(false);
    expect(verifyPassword('x', '')).toBe(false);
    expect(verifyPassword('x', 'md5:aaa:bbb')).toBe(false);
  });
});

describe('валидация email', () => {
  test('корректные email проходят', () => {
    expect(validateEmail('a@b.ru')).toBeNull();
    expect(validateEmail('user.name+tag@sub.domain.io')).toBeNull();
  });

  test('некорректные отклоняются с сообщением', () => {
    expect(validateEmail('')).toMatch(/укажите email/);
    expect(validateEmail('nope')).toMatch(/формат/);
    expect(validateEmail('a@')).toMatch(/формат/);
    expect(validateEmail(null)).toMatch(/укажите email/);
    expect(validateEmail('x'.repeat(255) + '@t.ru')).toMatch(/254/);
  });
});

describe('валидация пароля', () => {
  test('8–100 символов проходит', () => {
    expect(validatePassword('12345678')).toBeNull();
    expect(validatePassword('x'.repeat(100))).toBeNull();
  });

  test('короче 8 и длиннее 100 отклоняются', () => {
    expect(validatePassword('1234567')).toMatch(/минимум 8/);
    expect(validatePassword('x'.repeat(101))).toMatch(/100/);
    expect(validatePassword('')).toMatch(/минимум 8/);
  });
});
