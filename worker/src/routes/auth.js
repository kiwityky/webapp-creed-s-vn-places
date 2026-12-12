import { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { readJson } from '../lib/http.js';
import {
  COOKIE_NAME,
  TOKEN_TTL_SEC,
  passwordMatches,
  signToken,
  isAuthenticated,
  cookieOptions,
  getSecrets,
} from '../lib/auth.js';

const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES = 10;

export function clientIp(c) {
  return c.req.header('cf-connecting-ip') || 'unknown';
}

export function authRoutes() {
  const r = new Hono();

  r.post('/login', async (c) => {
    const body = await readJson(c);
    const { password, jwtSecret } = getSecrets(c.env);
    const db = c.env.DB;
    const ip = clientIp(c);
    const since = Date.now() - WINDOW_MS;
    const { n } = await db
      .prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND ts > ?')
      .bind(ip, since)
      .first();
    if (n >= MAX_FAILURES) {
      return c.json({ error: 'Đăng nhập sai quá nhiều lần, vui lòng thử lại sau 15 phút' }, 429);
    }
    if (!(await passwordMatches(body && body.password, password))) {
      await db.batch([
        db.prepare('DELETE FROM login_attempts WHERE ts <= ?').bind(since),
        db.prepare('INSERT INTO login_attempts (ip, ts) VALUES (?, ?)').bind(ip, Date.now()),
      ]);
      return c.json({ error: 'Sai mật khẩu' }, 401);
    }
    setCookie(c, COOKIE_NAME, await signToken(jwtSecret), {
      ...cookieOptions(c),
      maxAge: TOKEN_TTL_SEC,
      expires: new Date(Date.now() + TOKEN_TTL_SEC * 1000),
    });
    return c.json({ ok: true });
  });

  r.post('/logout', (c) => {
    deleteCookie(c, COOKIE_NAME, cookieOptions(c));
    return c.json({ ok: true });
  });

  r.get('/me', async (c) => c.json({ authenticated: await isAuthenticated(c) }));

  return r;
}
