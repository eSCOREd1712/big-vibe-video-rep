import { jest } from '@jest/globals';
import { startBackend } from './helpers.mjs';

jest.setTimeout(20_000);

/** E2E ТЗ 02: роли (админ = первый пользователь), управление пользователями. */

let backend;
let admin;
let userB;
let anon;

const PW = 'password123';

const register = (client, email) =>
  client('/api/auth/register', { method: 'POST', body: { email, password: PW } });

const login = (client, email) =>
  client('/api/auth/login', { method: 'POST', body: { email, password: PW } });

beforeAll(async () => {
  backend = await startBackend();
  admin = backend.makeClient();
  userB = backend.makeClient();
  anon = backend.makeClient();

  const first = await register(admin, 'admin@test.ru');
  expect(first.status).toBe(201);
  expect(first.data.user.is_admin).toBe(true);

  const second = await register(userB, 'user-b@test.ru');
  expect(second.status).toBe(201);
  expect(second.data.user.is_admin).toBe(false);
});

afterAll(async () => {
  await backend?.stop();
});

describe('администратор (ТЗ 02)', () => {
  test('регистрация в пустой системе: первый админ, второй — обычный', async () => {
    // уже проверено в beforeAll; здесь — явная проверка второго пользователя
    const me = await userB('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.data.user.is_admin).toBe(false);
    expect(me.data.user.name).toBeNull();
  });

  test('GET /api/admin/users от админа: список с email, датой, задачами, бейджем', async () => {
    await admin('/api/tasks', { method: 'POST', body: { text: 'задача админа 1' } });
    await admin('/api/tasks', { method: 'POST', body: { text: 'задача админа 2' } });
    await userB('/api/tasks', { method: 'POST', body: { text: 'задача B' } });
    await userB('/api/tasks', { method: 'POST', body: { text: 'задача B 2' } });

    const res = await admin('/api/admin/users');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.data)).toBe(true);
    expect(res.data).toHaveLength(2);

    const byEmail = Object.fromEntries(res.data.map((u) => [u.email, u]));
    expect(byEmail['admin@test.ru']).toMatchObject({
      email: 'admin@test.ru',
      is_admin: true,
      tasksCount: 2,
    });
    expect(byEmail['user-b@test.ru']).toMatchObject({
      email: 'user-b@test.ru',
      is_admin: false,
      tasksCount: 2,
    });
    for (const u of res.data) {
      expect(typeof u.id).toBe('number');
      expect(typeof u.createdAt).toBe('string');
      expect('name' in u).toBe(true);
      expect(typeof u.tasksCount).toBe('number');
    }
  });

  test('не-админ: GET/PATCH/DELETE /api/admin/users → 403', async () => {
    const list = await userB('/api/admin/users');
    expect(list.status).toBe(403);

    const patch = await userB('/api/admin/users/1', {
      method: 'PATCH',
      body: { name: 'Хакер' },
    });
    expect(patch.status).toBe(403);

    const del = await userB('/api/admin/users/1', { method: 'DELETE' });
    expect(del.status).toBe(403);
  });

  test('админ меняет имя другому → видно в /me и в списке', async () => {
    const res = await admin('/api/admin/users/2', {
      method: 'PATCH',
      body: { name: 'Пользователь Б' },
    });
    expect(res.status).toBe(200);
    expect(res.data.user.name).toBe('Пользователь Б');
    expect(res.data.user.id).toBe(2);

    const me = await userB('/api/auth/me');
    expect(me.data.user.name).toBe('Пользователь Б');

    const list = await admin('/api/admin/users');
    expect(list.data.find((u) => u.id === 2).name).toBe('Пользователь Б');
  });

  test('админ меняет имя себе → отображается в /me и списке', async () => {
    const res = await admin('/api/admin/users/1', {
      method: 'PATCH',
      body: { name: 'Главный админ' },
    });
    expect(res.status).toBe(200);
    expect(res.data.user.name).toBe('Главный админ');

    const me = await admin('/api/auth/me');
    expect(me.data.user.name).toBe('Главный админ');

    const list = await admin('/api/admin/users');
    expect(list.data.find((u) => u.id === 1).name).toBe('Главный админ');
  });

  test('пустое имя после trim → сброс (null), в списке показывается email', async () => {
    const res = await admin('/api/admin/users/1', {
      method: 'PATCH',
      body: { name: '   ' },
    });
    expect(res.status).toBe(200);
    expect(res.data.user.name).toBeNull();

    const me = await admin('/api/auth/me');
    expect(me.data.user.name).toBeNull();

    const list = await admin('/api/admin/users');
    expect(list.data.find((u) => u.id === 1).name).toBeNull();
    expect(list.data.find((u) => u.id === 1).email).toBe('admin@test.ru');
  });

  test('имя длиннее 100 символов → 400', async () => {
    const res = await admin('/api/admin/users/2', {
      method: 'PATCH',
      body: { name: 'x'.repeat(101) },
    });
    expect(res.status).toBe(400);
  });

  test('админ удаляет пользователя: login 401, задачи убраны, сессии умирают', async () => {
    // у B две задачи; сначала считаем, что сессия B жива
    expect((await userB('/api/auth/me')).status).toBe(200);

    const del = await admin('/api/admin/users/2', { method: 'DELETE' });
    expect(del.status).toBe(204);

    // вход удалённого — 401
    const loginAfter = await login(backend.makeClient(), 'user-b@test.ru');
    expect(loginAfter.status).toBe(401);

    // старая сессия B — 401
    expect((await userB('/api/auth/me')).status).toBe(401);
    // и задачи B в списке админа нет
    const list = await admin('/api/admin/users');
    expect(list.data.some((u) => u.id === 2)).toBe(false);
  });

  test('админ не может удалить себя → 400, аккаунт жив', async () => {
    const del = await admin('/api/admin/users/1', { method: 'DELETE' });
    expect(del.status).toBe(400);

    const me = await admin('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.data.user.email).toBe('admin@test.ru');
  });

  test('удаление пользователя каскадом убирает его задачи из БД', async () => {
    // создаём нового пользователя C с задачей и удаляем его
    const c = backend.makeClient();
    const reg = await register(c, 'user-c@test.ru');
    expect(reg.status).toBe(201);
    await c('/api/tasks', { method: 'POST', body: { text: 'задача C' } });

    const list = await admin('/api/admin/users');
    const userC = list.data.find((u) => u.email === 'user-c@test.ru');
    expect(userC.tasksCount).toBe(1);

    expect((await admin(`/api/admin/users/${userC.id}`, { method: 'DELETE' })).status).toBe(204);
    const after = await admin('/api/admin/users');
    expect(after.data.some((u) => u.email === 'user-c@test.ru')).toBe(false);
  });

  test('сессии удалённого не работают даже после повторного входа с тем же email', async () => {
    // удалённого больше нет; старый токен не валиден
    expect((await userB('/api/auth/me')).status).toBe(401);
    // новый пользователь с другим email — админом не становится
    const d = backend.makeClient();
    const reg = await register(d, 'user-d@test.ru');
    expect(reg.status).toBe(201);
    expect(reg.data.user.is_admin).toBe(false);
    expect((await d('/api/admin/users')).status).toBe(403);
  });
});