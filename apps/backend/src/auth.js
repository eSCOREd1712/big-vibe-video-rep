import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { usersRepo, sessionsRepo, revokedSessionsRepo, transaction } from './db.js';

// ---------- константы (технические решения ТЗ 01-auth) ----------

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 дней
const SESSION_COOKIE = 'session';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ТЗ 04: причина отзыва сессий при смене пароля админом + срок хранения записи.
export const REVOKED_REASON = 'password_changed_by_admin';
const REVOKED_TTL_DAYS = 30;

// ТЗ 06: максимальная длина имени — одна константа на все ручки переименования
// (своей у пользователя и админской), магическое число не дублируется.
export const NAME_MAX_LENGTH = 100;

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

/**
 * Причина отзыва токена из cookie запроса, или null.
 * Служит для ответа 401 с кодом password_changed_by_admin (ТЗ 04).
 */
export function revokedSessionReason(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  return revokedSessionsRepo.reason(token);
}

/** Текущий пользователь по сессии из cookie, или null. */
export function currentUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token) return null;
  const session = sessionsRepo.valid(token);
  if (!session) return null;
  // Отозванный токен (смена пароля админом) не пускает, даже если
  // строка сессии по какой-то причине ещё жива (ТЗ 04).
  if (revokedSessionsRepo.reason(token)) return null;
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
  revokedSessionsRepo.purgeOlderThan(REVOKED_TTL_DAYS);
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
  revokedSessionsRepo.purgeOlderThan(REVOKED_TTL_DAYS);
  return {
    user: {
      id: user.id,
      email: user.email,
      name: user.name ?? null,
      is_admin: !!user.is_admin,
      password_changed_by_admin: !!user.password_changed_by_admin,
    },
    session,
  };
}

/**
 * Смена пароля пользователя администратором (ТЗ 04).
 * - валидация 8–100 (400);
 * - пользователь должен существовать (404);
 * - все сессии пользователя убиваются, токены переносятся в revoked_sessions
 *   с причиной password_changed_by_admin — фронт покажет надпись на форме входа;
 * - при самосмене (админ меняет себе) текущая сессия админа сохраняется
 *   и флаг уведомления не ставится.
 */
export function setUserPasswordByAdmin({ adminId, userId, newPassword, keepToken = null }) {
  const passwordError = validatePassword(newPassword);
  if (passwordError) throw new AuthError(400, passwordError);

  const user = usersRepo.byIdWithHash(userId);
  if (!user) throw new AuthError(404, 'пользователь не найден');

  const selfChange = userId === adminId;

  transaction(() => {
    usersRepo.setPassword(userId, hashPassword(newPassword), { changedByAdmin: !selfChange });

    const tokens = sessionsRepo.listTokens(userId);
    const toRevoke = keepToken ? tokens.filter((t) => t !== keepToken) : tokens;
    if (toRevoke.length) revokedSessionsRepo.add(toRevoke, REVOKED_REASON);

    if (keepToken) sessionsRepo.removeOthers(userId, keepToken);
    else sessionsRepo.removeAll(userId);
  });

  return { ok: true };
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

/**
 * Смена имени самим пользователем (ТЗ 06). Правила сознательно отличаются от
 * админских (parseName в admin.js): имя обязательно — пустое после trim это
 * 400 «имя не может быть пустым», а не сброс в «не задано».
 * id берётся только из сессии (user.id), поля тела (id/email) игнорируются.
 * Возвращает пользователя в той же форме, что login() и /api/auth/me.
 */
export function renameMe(user, rawName) {
  if (typeof rawName !== 'string') throw new AuthError(400, 'поле name обязательно');
  const name = rawName.trim();
  if (name === '') throw new AuthError(400, 'имя не может быть пустым');
  if (name.length > NAME_MAX_LENGTH) {
    throw new AuthError(400, `имя длиннее ${NAME_MAX_LENGTH} символов`);
  }
  return usersRepo.setName(user.id, name);
}

export class AuthError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
