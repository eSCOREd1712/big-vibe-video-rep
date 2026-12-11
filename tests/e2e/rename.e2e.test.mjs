import { jest } from '@jest/globals';
import { startBackend } from './helpers.mjs';

jest.setTimeout(20_000);

// Состояние файла (порядок тестов ниже описан и зависит только от них самих):
// первый зарегистрированный — админ; userA меняет имя себе; userB — жертва
// для проверки «id из тела игнорируется» и регресса админ-переименования.
let backend;
let admin;
let userA;
let userB;
let userBId;
let noSession;

beforeAll(async () => {
  backend = await startBackend();

  admin = backend.makeClient();
  await admin('/api/auth/register', {
    method: 'POST',
    body: { email: 'admin@test.ru', password: 'password123' },
  });

  userA = backend.makeClient();
  await userA('/api/auth/register', {
    method: 'POST',
    body: { email: 'user-a@test.ru', password: 'password123' },
  });

  userB = backend.makeClient();
  const regB = await userB('/api/auth/register', {
    method: 'POST',
    body: { email: 'user-b@test.ru', password: 'password123' },
  });
  expect(regB.status).toBe(201);
  userBId = regB.data.user.id;

  // клиент без сессии (никогда не логинился)
  noSession = backend.makeClient();
});

afterAll(async () => {
  await backend?.stop();
});

test('без сессии PATCH /api/auth/name → 401', async () => {
  const res = await noSession('/api/auth/name', { method: 'PATCH', body: { name: 'Вася' } });
  expect(res.status).toBe(401);
  expect(res.data.error).toBeTruthy();
});

test('пользователь меняет имя на валидное → 200, новое имя в ответе и в /me', async () => {
  const res = await userA('/api/auth/name', { method: 'PATCH', body: { name: 'Вася Пупкин' } });
  expect(res.status).toBe(200);
  // та же форма объекта, что в /api/auth/me
  expect(Object.keys(res.data.user).sort()).toEqual(
    ['email', 'id', 'is_admin', 'name', 'password_changed_by_admin'].sort(),
  );
  expect(res.data.user.name).toBe('Вася Пупкин');
  expect(res.data.user.email).toBe('user-a@test.ru');
  expect(res.data.user.is_admin).toBe(false);
  expect(res.data.user.password_changed_by_admin).toBe(false);

  const me = await userA('/api/auth/me');
  expect(me.status).toBe(200);
  expect(me.data.user.name).toBe('Вася Пупкин');
});

test('пробелы по краям обрезаются: {name: "  Вася  "} → сохранено «Вася»', async () => {
  const res = await userA('/api/auth/name', { method: 'PATCH', body: { name: '  Вася  ' } });
  expect(res.status).toBe(200);
  expect(res.data.user.name).toBe('Вася');

  const me = await userA('/api/auth/me');
  expect(me.data.user.name).toBe('Вася');
});

test('пустое имя "" → 400, имя не изменилось', async () => {
  const res = await userA('/api/auth/name', { method: 'PATCH', body: { name: '' } });
  expect(res.status).toBe(400);

  const me = await userA('/api/auth/me');
  expect(me.data.user.name).toBe('Вася');
});

test('имя из одних пробелов → 400 «имя не может быть пустым»', async () => {
  const res = await userA('/api/auth/name', { method: 'PATCH', body: { name: '   ' } });
  expect(res.status).toBe(400);
  expect(res.data.error).toBe('имя не может быть пустым');

  const me = await userA('/api/auth/me');
  expect(me.data.user.name).toBe('Вася');
});

test('имя 100 символов → 200; 101 символ → 400, имя не изменилось', async () => {
  const ok = await userA('/api/auth/name', {
    method: 'PATCH',
    body: { name: 'x'.repeat(100) },
  });
  expect(ok.status).toBe(200);
  expect(ok.data.user.name).toBe('x'.repeat(100));

  const tooLong = await userA('/api/auth/name', {
    method: 'PATCH',
    body: { name: 'y'.repeat(101) },
  });
  expect(tooLong.status).toBe(400);
  expect(tooLong.data.error).toBe('имя длиннее 100 символов');

  const me = await userA('/api/auth/me');
  expect(me.data.user.name).toBe('x'.repeat(100));
});

test('name не строка (число, undefined, null) → 400', async () => {
  for (const body of [{ name: 42 }, { name: null }, {}]) {
    const res = await userA('/api/auth/name', { method: 'PATCH', body });
    expect(res.status).toBe(400);
  }

  const me = await userA('/api/auth/me');
  expect(me.data.user.name).toBe('x'.repeat(100));
});

test('сессия жива после смены имени: тот же cookie → /api/auth/me 200', async () => {
  const me = await userA('/api/auth/me');
  expect(me.status).toBe(200);
  expect(me.data.user.email).toBe('user-a@test.ru');
});

test('ручка меняет имя только текущей сессии: id/email в теле игнорируются', async () => {
  const res = await userA('/api/auth/name', {
    method: 'PATCH',
    body: { name: 'Только по сессии', id: userBId, email: 'attacker@test.ru' },
  });
  expect(res.status).toBe(200);
  expect(res.data.user.name).toBe('Только по сессии');
  expect(res.data.user.email).toBe('user-a@test.ru'); // email из тела не подхватился

  // userB не переименован: его имя по-прежнему пустое
  const meB = await userB('/api/auth/me');
  expect(meB.status).toBe(200);
  expect(meB.data.user.name).toBeNull();
  expect(meB.data.user.email).toBe('user-b@test.ru');
});

test('админ-переименование по-прежнему работает: PATCH /api/admin/users/:id → 200 (регресс)', async () => {
  const res = await admin(`/api/admin/users/${userBId}`, {
    method: 'PATCH',
    body: { name: 'Админ переименовал' },
  });
  expect(res.status).toBe(200);
  expect(res.data.user.name).toBe('Админ переименовал');

  const meB = await userB('/api/auth/me');
  expect(meB.data.user.name).toBe('Админ переименовал');
});
