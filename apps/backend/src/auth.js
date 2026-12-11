import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { usersRepo, sessionsRepo, transaction } from './db.js';

// ---------- константы (технические решения ТЗ 01-auth) ----------

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 дней
const SESSION_COOKIE = 'session';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- пароли (scrypt, zero-dep) ----------

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password, stored) {
  const [scheme, salt, hash] = String(stored || '').split(':');
  if (scheme !== 'scrypt' || !salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

// ---------- валидация ----------

export function validateEmail(email) {
  if (typeof email !== 'string' || email.length === 0) return 'укажите email';
  if (email.length > 254) return 'email длиннее 254 символов';
  if (!EMAIL_RE.test(email)) return 'некорректный формат email';
  return null;
}

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length < 8) return 'пароль минимум 8 символов';
  if (password.length > 100) return 'пароль длиннее 100 символов';
  return null;
}

// ---------- сессии ----------

function sessionExpiry() {
  return new Date(Date.now() + SESSION_TTL_MS).toISOString();
}

/**
 * Создать сессию и вернуть параметры Set-Cookie.
 * Secure ставится всегда: на бою TLS терминируется на nginx-proxy,
 * локально cookie по http://localhost всё равно работает (Secure-флаг
 * в браузерах считается соблюдённым для localhost).
 */
export function sessionCookie() {
  const token = randomBytes(32).toString('hex');
  return { token, expiresAt: sessionExpiry(), header: cookieHeader(token, SESSION_TTL_MS) };
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=0`;
}

function cookieHeader(token, maxAgeMs) {
  const maxAgeSec = Math.floor(maxAgeMs / 1000);
  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=${maxAgeSec}`;
}

/** Распарсить заголовок Cookie -> { [name]: value }. */
export function parseCookies(req) {
  const header = req.headers.cookie;
  if (!header) return {};
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}

/** Текущий пользователь по сессии из cookie, или null. */
export function currentUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const session = sessionsRepo.valid(token);
  if (!session) return null;
  const user = usersRepo.byId(session.userId);
  return user ? { ...user, token } : null;
}

/** Удалить сессию текущего пользователя (logout). */
export function destroySession(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) sessionsRepo.remove(token);
}

// ---------- регистрация / вход ----------

export function register(emailRaw, password) {
  const emailError = validateEmail(emailRaw);
  if (emailError) throw new AuthError(400, emailError);
  const passwordError = validatePassword(password);
  if (passwordError) throw new AuthError(400, passwordError);

  const email = emailRaw.trim().toLowerCase();
  if (usersRepo.byEmail(email)) throw new AuthError(409, 'пользователь с таким email уже зарегистрирован');

  const passwordHash = hashPassword(password);
  // Проверка «первый в пустой системе» и вставка — в одной транзакции,
  // иначе два одновременных регистра оба получат is_admin.
  const user = transaction(() => usersRepo.create(email, passwordHash, usersRepo.count() === 0));

  const session = sessionCookie();
  sessionsRepo.create(session.token, user.id, session.expiresAt);
  sessionsRepo.purgeExpired();
  return { user, session };
}

export function login(emailRaw, password) {
  const emailError = validateEmail(emailRaw);
  if (emailError) throw new AuthError(400, emailError);
  if (typeof password !== 'string' || password.length === 0) {
    throw new AuthError(400, 'укажите пароль');
  }

  const user = usersRepo.byEmail(emailRaw.trim().toLowerCase());
  // Всегда одна и та же ошибка — не раскрываем, существует ли email (ТЗ).
  if (!user || !verifyPassword(password, user.password_hash)) {
    throw new AuthError(401, 'неверный email или пароль');
  }

  const session = sessionCookie();
  sessionsRepo.create(session.token, user.id, session.expiresAt);
  sessionsRepo.purgeExpired();
  return { user: { id: user.id, email: user.email, name: user.name ?? null, is_admin: !!user.is_admin }, session };
}

/**
 * Смена пароля (ТЗ 03). Порядок проверок фиксирован: сначала формат нового
 * (400, чтобы не давать оракул по существованию пароля), потом старый (401).
 * Прочие сессии пользователя убиваются, текущая — остаётся.
 */
export function changePassword(userId, currentToken, oldPassword, newPassword) {
  const newPasswordError = validatePassword(newPassword);
  if (newPasswordError) throw new AuthError(400, newPasswordError);
  if (typeof oldPassword !== 'string' || oldPassword.length === 0) {
    throw new AuthError(401, 'неверный старый пароль');
  }

  const user = usersRepo.byIdWithHash(userId);
  if (!user || !verifyPassword(oldPassword, user.password_hash)) {
    throw new AuthError(401, 'неверный старый пароль');
  }

  usersRepo.setPassword(userId, hashPassword(newPassword));
  sessionsRepo.removeOthers(userId, currentToken);
}

export class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
