import { scryptSync, randomBytes, timingSafeEqual, createHmac } from 'node:crypto';

const SESSION_HOURS = 8;
const COOKIE = 'session';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
}

// חישוב גם כשהמשתמש לא קיים, כדי שזמן התגובה לא יסגיר אילו כתובות רשומות
const DUMMY = hashPassword(randomBytes(12).toString('hex'));

export function checkPassword(password, stored) {
  const [salt, hash] = (stored ?? DUMMY).split(':');
  const same = timingSafeEqual(scryptSync(password, salt, 32), Buffer.from(hash, 'hex'));
  return same && Boolean(stored);
}

export const sign = (value, secret) => createHmac('sha256', secret).update(value).digest('base64url');

export function sessionCookie(user, { secret, secure }) {
  const body = `${user.id}.${user.session_version}.${Date.now() + SESSION_HOURS * 3600_000}`;
  return cookie(`${body}.${sign(body, secret)}`, SESSION_HOURS * 3600, secure);
}

export const clearCookie = ({ secure }) => cookie('', 0, secure);

function cookie(value, maxAge, secure) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure ? '; Secure' : ''}`;
}

export async function userFromRequest(req, { store, secret }) {
  const raw = (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
  if (!raw) return null;
  const [id, version, expires, signature, extra] = raw.split('.');
  if (!signature || extra !== undefined) return null;
  const expected = Buffer.from(sign(`${id}.${version}.${expires}`, secret));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (Number(expires) < Date.now()) return null;
  const user = await store.getUser(id);
  return user && String(user.session_version) === version ? user : null;
}
