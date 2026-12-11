import { jest } from '@jest/globals';
import { startBackend } from './helpers.mjs';

jest.setTimeout(20_000);

/** E2E ТЗ 03: личный кабинет — смена пароля и статистика. */

let backend;
let user;
let other; // вторая сессия того же пользователя
let anon;
let admin;

const PW = 'password123';
const NEW_PW = 'newpassword456';

beforeAll(async () => {
  backend = await startBackend();
  user = backend.makeClient();
  anon = backend.makeClient();

  const reg = await user('/api/auth/register', {
    method: 'POST',
    body: { email: 'cabinet@test.ru', password: PW },
  });
  expect(reg.status).toBe(201);

  // вторая сессия того же пользователя (вход в «другом браузере»)
  other = backend.makeClient();
  const relog = await other('/api/auth/login', {
    method: 'POST',
    body: { email: 'cabinet@test.ru', password: PW },
  });
  expect(relog.status).toBe(200);

  // админ — первый пользователь; «cabinet» регистрировался первым, значит он админ.
  // Для сценариев смены имени админом нужен отдельный файл — используем самого
  // пользователя: он админ и может переименовать себя.
  admin = user;
});

afterAll(async () => {
  await backend?.stop();
});

describe('смена пароля (PATCH /api/auth/password)', () => {
  test('без сессии → 401', async () => {
    const res = await anon('/api/auth/password', {
      method: 'PATCH',
      body: { oldPassword: PW, newPassword: NEW_PW },
    });
    expect(res.status).toBe(401);
  });

  test('невалидный новый (короткий/длинный) → 400, пароль не изменился', async () => {
    const short = await user('/api/auth/password', {
      method: 'PATCH',
      body: { oldPassword: PW, newPassword: 'коротк' }, // 6 символов
    });
    expect(short.status).toBe(400);

    const long = await user('/api/auth/password', {
      method: 'PATCH',
      body: { oldPassword: PW, newPassword: 'x'.repeat(101) },
    });
    expect(long.status).toBe(400);

    // вход по старому паролю по-прежнему работает
    const probe = backend.makeClient();
    const login = await probe('/api/auth/login', {
      method: 'POST',
      body: { email: 'cabinet@test.ru', password: PW },
    });
    expect(login.status).toBe(200);
  });

  test('неверный старый → 401 «неверный старый пароль», вход по старому работает', async () => {
    const res = await user('/api/auth/password', {
      method: 'PATCH',
      body: { oldPassword: 'wrong-password', newPassword: NEW_PW },
    });
    expect(res.status).toBe(401);
    expect(res.data.error).toBe('неверный старый пароль');

    const probe = backend.makeClient();
    const login = await probe('/api/auth/login', {
      method: 'POST',
      body: { email: 'cabinet@test.ru', password: PW },
    });
    expect(login.status).toBe(200);
  });

  test('успех: 200, вход по новому 200, по старому 401', async () => {
    const res = await user('/api/auth/password', {
      method: 'PATCH',
      body: { oldPassword: PW, newPassword: NEW_PW },
    });
    expect(res.status).toBe(200);

    const withOld = backend.makeClient();
    expect(
      (await withOld('/api/auth/login', { method: 'POST', body: { email: 'cabinet@test.ru', password: PW } })).status,
    ).toBe(401);

    const withNew = backend.makeClient();
    expect(
      (await withNew('/api/auth/login', { method: 'POST', body: { email: 'cabinet@test.ru', password: NEW_PW } })).status,
    ).toBe(200);
  });

  test('прочие сессии убиты: «другой браузер» → 401 на /me, текущая работает', async () => {
    expect((await other('/api/auth/me')).status).toBe(401);
    expect((await user('/api/auth/me')).status).toBe(200);
  });

  test('повторная смена со старым паролем → 401 (хэш уже новый)', async () => {
    const res = await user('/api/auth/password', {
      method: 'PATCH',
      body: { oldPassword: PW, newPassword: NEW_PW },
    });
    expect(res.status).toBe(401);
  });
});

describe('статистика (GET /api/stats/me)', () => {
  test('без сессии → 401', async () => {
    const res = await anon('/api/stats/me');
    expect(res.status).toBe(401);
  });

  test('username = name, если задан (иначе email); после смены имени обновился', async () => {
    // до имени — email
    const before = await user('/api/stats/me');
    expect(before.status).toBe(200);
    expect(before.data.username).toBe('cabinet@test.ru');
    expect(typeof before.data.doneCount).toBe('number');

    // пользователь — админ (первый), переименовывает себя
    const me = await user('/api/auth/me');
    const rename = await user(`/api/admin/users/${me.data.user.id}`, {
      method: 'PATCH',
      body: { name: 'Кабинетный' },
    });
    expect(rename.status).toBe(200);

    const after = await user('/api/stats/me');
    expect(after.data.username).toBe('Кабинетный');
  });

  test('счётчик живой: 3 задачи, 2 выполнены → 2; удаление выполненной → 1', async () => {
    const ids = [];
    for (const text of ['одна', 'две', 'три']) {
      const res = await user('/api/tasks', { method: 'POST', body: { text } });
      ids.push(res.data.id);
    }
    await user(`/api/tasks/${ids[0]}`, { method: 'PATCH', body: { done: true } });
    await user(`/api/tasks/${ids[1]}`, { method: 'PATCH', body: { done: true } });

    let stats = await user('/api/stats/me');
    expect(stats.data.doneCount).toBe(2);

    await user(`/api/tasks/${ids[0]}`, { method: 'DELETE' });
    stats = await user('/api/stats/me');
    expect(stats.data.doneCount).toBe(1);
  });
});