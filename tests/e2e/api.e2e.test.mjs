import { jest } from '@jest/globals';
import { startBackend } from './helpers.mjs';

jest.setTimeout(20_000);

/** E2E: API сценарии — регистрация/вход, задачи, изоляция пользователей. */

let backend;
let userA; // клиент с сессией пользователя A
let userB; // клиент с сессией пользователя B
let anonymous; // клиент без сессии

beforeAll(async () => {
  backend = await startBackend();
  userA = backend.makeClient();
  userB = backend.makeClient();
  anonymous = backend.makeClient();

  const reg = await userA('/api/auth/register', {
    method: 'POST',
    body: { email: 'user-a@test.ru', password: 'password123' },
  });
  expect(reg.status).toBe(201);

  const regB = await userB('/api/auth/register', {
    method: 'POST',
    body: { email: 'user-b@test.ru', password: 'password123' },
  });
  expect(regB.status).toBe(201);
});

afterAll(async () => {
  await backend?.stop();
});

describe('аутентификация', () => {
  test('health публичный: 200 без сессии', async () => {
    const res = await anonymous('/api/health');
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ status: 'ok' });
  });

  test('регистрация: 201, пользователь в ответе, httpOnly cookie-сессия', async () => {
    const oneOff = backend.makeClient();
    const res = await oneOff('/api/auth/register', {
      method: 'POST',
      body: { email: 'register-check@test.ru', password: 'password123' },
    });
    expect(res.status).toBe(201);
    expect(res.data.user.email).toBe('register-check@test.ru');
    expect(res.headers.get('set-cookie')).toMatch(/session=[0-9a-f]+; HttpOnly/);
  });

  test('повторный email (регистр не важен) -> 409', async () => {
    const res = await userA('/api/auth/register', {
      method: 'POST',
      body: { email: 'USER-A@test.ru', password: 'password123' },
    });
    expect(res.status).toBe(409);
  });

  test('невалидный email / короткий пароль -> 400', async () => {
    const badEmail = await userA('/api/auth/register', { method: 'POST', body: { email: 'nope', password: 'password123' } });
    expect(badEmail.status).toBe(400);
    const shortPass = await userA('/api/auth/register', { method: 'POST', body: { email: 'ok@test.ru', password: 'short' } });
    expect(shortPass.status).toBe(400);
  });

  test('вход: верный пароль 200, неверный 401 (ошибка не раскрывает причину)', async () => {
    const ok = await userA('/api/auth/login', {
      method: 'POST',
      body: { email: 'user-a@test.ru', password: 'password123' },
    });
    expect(ok.status).toBe(200);
    expect(ok.data.user.email).toBe('user-a@test.ru');

    const wrongPass = await userA('/api/auth/login', {
      method: 'POST',
      body: { email: 'user-a@test.ru', password: 'wrong-password' },
    });
    const noUser = await userA('/api/auth/login', {
      method: 'POST',
      body: { email: 'nosuch@test.ru', password: 'password123' },
    });
    expect(wrongPass.status).toBe(401);
    expect(noUser.status).toBe(401);
    expect(wrongPass.data.error).toBe(noUser.data.error);
  });

  test('/me: с сессией 200, без сессии 401', async () => {
    const authed = await userA('/api/auth/me');
    expect(authed.status).toBe(200);
    expect(authed.data.user.email).toBe('user-a@test.ru');

    const res = await anonymous('/api/auth/me');
    expect(res.status).toBe(401);
  });

  test('logout: 204, сессия больше не действует', async () => {
    const oneOff = backend.makeClient();
    await oneOff('/api/auth/register', {
      method: 'POST',
      body: { email: 'logout-check@test.ru', password: 'password123' },
    });
    const out = await oneOff('/api/auth/logout', { method: 'POST' });
    expect(out.status).toBe(204);
    const after = await oneOff('/api/auth/me');
    expect(after.status).toBe(401);
  });

  test('сессия переживает последовательные запросы (cookie работает)', async () => {
    const me1 = await userA('/api/auth/me');
    const me2 = await userA('/api/auth/me');
    expect(me1.status).toBe(200);
    expect(me2.status).toBe(200);
    expect(me2.data.user.id).toBe(me1.data.user.id);
  });
});

describe('задачи: создание, выполнение, изоляция', () => {
  test('неавторизованный: любой запрос к задачам -> 401', async () => {
    const get = await anonymous('/api/tasks');
    expect(get.status).toBe(401);
    const post = await anonymous('/api/tasks', { method: 'POST', body: { text: 'нет сессии' } });
    expect(post.status).toBe(401);
  });

  test('создание задачи: 201, done=false', async () => {
    const res = await userA('/api/tasks', { method: 'POST', body: { text: 'задача A-1' } });
    expect(res.status).toBe(201);
    expect(res.data.text).toBe('задача A-1');
    expect(res.data.done).toBe(false);
  });

  test('пустой текст -> 400, текст длиннее 500 -> 400', async () => {
    const empty = await userA('/api/tasks', { method: 'POST', body: { text: '   ' } });
    expect(empty.status).toBe(400);
    const tooLong = await userA('/api/tasks', { method: 'POST', body: { text: 'x'.repeat(501) } });
    expect(tooLong.status).toBe(400);
  });

  test('список: только свои задачи', async () => {
    const res = await userA('/api/tasks');
    expect(res.status).toBe(200);
    expect(res.data.map((t) => t.text)).toEqual(['задача A-1']);
    const resB = await userB('/api/tasks');
    expect(resB.data).toEqual([]);
  });

  test('пометка выполненной: PATCH done -> true, видна и в списке', async () => {
    const list = await userA('/api/tasks');
    const id = list.data[0].id;
    const patched = await userA(`/api/tasks/${id}`, { method: 'PATCH', body: { done: true } });
    expect(patched.status).toBe(200);
    expect(patched.data.done).toBe(true);
    const after = await userA('/api/tasks');
    expect(after.data.find((t) => t.id === id).done).toBe(true);
  });

  test('переименование: PATCH text -> 200', async () => {
    const list = await userA('/api/tasks');
    const id = list.data[0].id;
    const res = await userA(`/api/tasks/${id}`, { method: 'PATCH', body: { text: 'задача A-1 (обновлена)' } });
    expect(res.status).toBe(200);
    expect(res.data.text).toBe('задача A-1 (обновлена)');
  });

  test('изоляция: B не видит задачи A, правка/удаление чужой -> 404', async () => {
    const foreignList = await userA('/api/tasks');
    const foreignId = foreignList.data[0].id;

    const mine = await userB('/api/tasks');
    expect(mine.data).toEqual([]);

    const patch = await userB(`/api/tasks/${foreignId}`, { method: 'PATCH', body: { done: true } });
    expect(patch.status).toBe(404);

    const del = await userB(`/api/tasks/${foreignId}`, { method: 'DELETE' });
    expect(del.status).toBe(404);

    const stillThere = await userA(`/api/tasks/${foreignId}`);
    expect(stillThere.status).toBe(200); // задача A не пострадала
  });

  test('удаление своей задачи -> 204, в списке её больше нет', async () => {
    const created = await userA('/api/tasks', { method: 'POST', body: { text: 'временная' } });
    const res = await userA(`/api/tasks/${created.data.id}`, { method: 'DELETE' });
    expect(res.status).toBe(204);
    const list = await userA('/api/tasks');
    expect(list.data.find((t) => t.id === created.data.id)).toBeUndefined();
  });

  test('«удалить выполненные»: удаляются только done=true', async () => {
    // готовим состояние: одна выполненная, одна нет
    await userA('/api/tasks', { method: 'POST', body: { text: 'невыполненная' } });
    const list = await userA('/api/tasks');
    const doneOne = list.data.find((t) => t.done);
    expect(doneOne).toBeTruthy();

    const res = await userA('/api/tasks?done=true', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect(res.data.removed).toBe(1);

    const after = await userA('/api/tasks');
    expect(after.data.find((t) => t.id === doneOne.id)).toBeUndefined();
    expect(after.data.some((t) => t.text === 'невыполненная')).toBe(true);
  });
});
