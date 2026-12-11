import { usersRepo } from './db.js';
import { AuthError, setUserPasswordByAdmin } from './auth.js';

/**
 * Админ-операции ТЗ 02-admin. HTTP-обвязка (маршруты, тело запроса)
 * остаётся в server.js, здесь — проверка роли и работа с usersRepo.
 */

const NAME_MAX_LENGTH = 100;

/** Роль-проверка: только администратор, иначе 403. */
export function requireAdmin(user) {
  if (!user) throw new AuthError(401, 'не авторизован');
  if (!user.is_admin) throw new AuthError(403, 'доступ запрещён: требуются права администратора');
  return user;
}

/** Список всех пользователей с датой регистрации и количеством задач. */
export function listUsers(user) {
  requireAdmin(user);
  return usersRepo.list();
}

/** Имя из тела запроса: {name} -> строка или null (сброс). */
export function parseName(raw) {
  if (raw === undefined || raw === null) throw new AuthError(400, 'поле name обязательно');
  if (typeof raw !== 'string') throw new AuthError(400, 'name должен быть строкой');
  const name = raw.trim();
  if (name === '') return null; // пустое имя = «не задано», в UI показывается email
  if (name.length > NAME_MAX_LENGTH) {
    throw new AuthError(400, `имя длиннее ${NAME_MAX_LENGTH} символов`);
  }
  return name;
}

/** Сменить имя любого пользователя, включая себя. */
export function renameUser(admin, id, rawName) {
  requireAdmin(admin);
  const user = usersRepo.setName(id, parseName(rawName));
  if (!user) throw new AuthError(404, 'пользователь не найден');
  return user;
}

/** Удалить пользователя вместе с его задачами и сессиями; себя — нельзя. */
export function removeUser(admin, id) {
  requireAdmin(admin);
  if (id === admin.id) throw new AuthError(400, 'нельзя удалить самого себя');
  if (!usersRepo.remove(id)) throw new AuthError(404, 'пользователь не найден');
}

/**
 * Задать пароль пользователя (ТЗ 04). Себя — можно (сессия сохраняется,
 * уведомление не ставится); другому — все его сессии разлогиниваются.
 */
export function setPassword(admin, id, newPassword, currentToken) {
  requireAdmin(admin);
  if (!usersRepo.byId(id)) throw new AuthError(404, 'пользователь не найден');
  return setUserPasswordByAdmin({ adminId: admin.id, userId: id, newPassword, keepToken: currentToken });
}
