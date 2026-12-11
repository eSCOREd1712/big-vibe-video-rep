import { jest } from '@jest/globals';
import { startBackend } from './helpers.mjs';

jest.setTimeout(20_000);

/**
 * E2E ТЗ 04: админ задаёт пароль пользователя (PATCH /api/admin/users/:id/password).
 * Порядок тестов внутри файла важен — состояние разделяется (см. docs/testing.md).
 */

let backend;
let admin; // первый зарегистрированный = админ
let userB; // обычный пользователь, над которым ставят эксперименты
let userC; // второй обычный (не-админ для проверки 403)
let anon; // клиент без сессии
let b1; // две сессии B («два браузера») — используются в тестах ниже
let b2;

const PW = 'userpass123';

const register = (client, email, password = PW) =>
  client('/api/auth/register', { method: 'POST', body: { email, password } });

const login = (client, email, password) =>
  client('/api/auth/login', { method: 'POST', body: { email, password } });

beforeAll(async () => {
  backend = await startBackend();
  admin = backend.makeClient();
  userB = backend.makeClient();
  userC = backend.makeClient();
  anon = backend.makeClient();

  const first = await register(admin, 'admin@test.ru', 'adminpass123');
  expect(first.status).toBe(201);
  expect(first.data.user.is_admin).toBe(true);

  const second = await register(userB, 'user-b@test.ru', PW);
  expect(second.status).toBe(201);
  expect(second.data.user.is_admin).toBe(false);

  const third = await register(userC, 'user-c@test.ru', PW);
  expect(third.status).toBe(201);
});

afterAll(async () => {
  await backend?.stop();
});

describe('PATCH /api/admin/users/:id/password (ТЗ 04)', () => {
  test('не-админ: 403, пароль не изменился', async () => {
    const list = await admin('/api/admin/users');
    const b = list.data.find((u) => u.email === 'user-b@test.ru');

    const res = await userC(`/api/admin/users/${b.id}/password`, {
      method: 'PATCH',
      body: { password: 'hackedpass1' },
    });
    expect(res.status).toBe(403);

    // пароль B не изменился — вход по старому работает
    const probe = backend.makeClient();
    expect((await login(probe, 'user-b@test.ru', PW)).status).toBe(200);
  });

  test('без сессии: 401', async () => {
    const res = await anon('/api/admin/users/2/password', {
      method: 'PATCH',
      body: { password: 'whatever123' },
    });
    expect(res.status).toBe(401);
  });

  test('пароль короче 8 / длиннее 100 → 400, пароль не изменился', async () => {
    const res = await admin('/api/admin/users/2/password', {
      method: 'PATCH',
      body: { password: 'коротк' }, // 6 символов
    });
    expect(res.status).toBe(400);

    const long = await admin('/api/admin/users/2/password', {
      method: 'PATCH',
      body: { password: 'x'.repeat(101) },
    });
    expect(long.status).toBe(400);

    // вход по старому паролю по-прежнему работает
    const probe = backend.makeClient();
    expect((await login(probe, 'user-b@test.ru', PW)).status).toBe(200);
  });

  test('несуществующий id → 404', async () => {
    const res = await admin('/api/admin/users/99999/password', {
      method: 'PATCH',
      body: { password: 'validpass123' },
    });
    expect(res.status).toBe(404);
  });

  test('админ задаёт валидный пароль: 200; вход по новому 200, по старому 401', async () => {
    const res = await admin('/api/admin/users/2/password', {
      method: 'PATCH',
      body: { password: 'adminset123' },
    });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ ok: true });

    const withOld = backend.makeClient();
    expect((await login(withOld, 'user-b@test.ru', PW)).status).toBe(401);

    const withNew = backend.makeClient();
    expect((await login(withNew, 'user-b@test.ru', 'adminset123')).status).toBe(200);
  });

  test('все сессии пользователя убиты: два клиента → оба 401 на /api/auth/me', async () => {
    // две свежие сессии B («два браузера»)
    b1 = backend.makeClient();
    b2 = backend.makeClient();
    expect((await login(b1, 'user-b@test.ru', 'adminset123')).status).toBe(200);
    expect((await login(b2, 'user-b@test.ru', 'adminset123')).status).toBe(200);
    expect((await b1('/api/auth/me')).status).toBe(200);
    expect((await b2('/api/auth/me')).status).toBe(200);

    const res = await admin('/api/admin/users/2/password', {
      method: 'PATCH',
      body: { password: 'finalpass456' },
    });
    expect(res.status).toBe(200);

    expect((await b1('/api/auth/me')).status).toBe(401);
    expect((await b2('/api/auth/me')).status).toBe(401);
  });

  test('отозванная сессия: 401 с code password_changed_by_admin; обычная невалидная — без code', async () => {
    // b2 всё ещё держит токен, отозванный сменой пароля из прошлого теста
    const revoked = await b2('/api/auth/me');
    expect(revoked.status).toBe(401);
    expect(revoked.data.code).toBe('password_changed_by_admin');
    expect(revoked.data.error).toContain('пароль изменён администратором');

    // обычная невалидная сессия (истёкшая/чужая) — 401 без кода
    const plain = backend.makeClient();
    const res = await plain('/api/auth/me', { headers: { Cookie: 'session=expired-or-unknown-token' } });
    expect(res.status).toBe(401);
    expect(res.data.code).toBeUndefined();
  });

  test('после смены админом /me отдаёт флаг true; после самостоятельной смены — false', async () => {
    const b3 = backend.makeClient();
    expect((await login(b3, 'user-b@test.ru', 'finalpass456')).status).toBe(200);

    const me = await b3('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.data.user.password_changed_by_admin).toBe(true);

    // смена пароля в личном кабинете (ТЗ 03) снимает флаг
    const changed = await b3('/api/auth/password', {
      method: 'PATCH',
      body: { oldPassword: 'finalpass456', newPassword: 'myownpass123' },
    });
    expect(changed.status).toBe(200);

    const meAfter = await b3('/api/auth/me');
    expect(meAfter.status).toBe(200);
    expect(meAfter.data.user.password_changed_by_admin).toBe(false);

    // и после следующего входа окно больше не показывается (флаг остаётся 0)
    const b4 = backend.makeClient();
    await login(b4, 'user-b@test.ru', 'myownpass123');
    expect((await b4('/api/auth/me')).data.user.password_changed_by_admin).toBe(false);
  });

  test('админ меняет пароль себе: 200, текущая сессия жива, флаг false', async () => {
    const res = await admin('/api/admin/users/1/password', {
      method: 'PATCH',
      body: { password: 'adminnew123' },
    });
    expect(res.status).toBe(200);

    // текущая сессия админа не разлогинена
    const me = await admin('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.data.user.email).toBe('admin@test.ru');
    expect(me.data.user.password_changed_by_admin).toBe(false);

    // по новому паролю вход работает
    const probe = backend.makeClient();
    expect((await login(probe, 'admin@test.ru', 'adminnew123')).status).toBe(200);
  });

  test('удаление себя по-прежнему 400 (регресс ТЗ 02)', async () => {
    const res = await admin('/api/admin/users/1', { method: 'DELETE' });
    expect(res.status).toBe(400);
    expect((await admin('/api/auth/me')).status).toBe(200);
  });
});
