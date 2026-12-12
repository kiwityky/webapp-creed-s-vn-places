import { sign, verify } from 'hono/jwt';
import { getCookie } from 'hono/cookie';
import { HttpError } from './http.js';

export const COOKIE_NAME = 'token';
export const TOKEN_TTL_SEC = 30 * 24 * 60 * 60;

const enc = new TextEncoder();

async function sha256(s) {
  return crypto.subtle.digest('SHA-256', enc.encode(String(s)));
}

// Constant-time comparison: hash both sides (equal length), then timingSafeEqual.
export async function passwordMatches(input, expected) {
  if (typeof input !== 'string' || typeof expected !== 'string' || !expected) return false;
  const [a, b] = await Promise.all([sha256(input), sha256(expected)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

export function getSecrets(env) {
  const password = env.APP_PASSWORD;
  const jwtSecret = env.JWT_SECRET;
  if (!password || !jwtSecret) {
    throw new HttpError(
      500,
      'Máy chủ chưa cấu hình APP_PASSWORD/JWT_SECRET (chạy: npx wrangler secret put APP_PASSWORD và JWT_SECRET)'
    );
  }
  return { password, jwtSecret };
}

export async function signToken(secret) {
  const now = Math.floor(Date.now() / 1000);
  return sign({ sub: 'owner', iat: now, exp: now + TOKEN_TTL_SEC }, secret, 'HS256');
}

export async function isAuthenticated(c) {
  const token = getCookie(c, COOKIE_NAME);
  if (!token) return false;
  const { jwtSecret } = getSecrets(c.env);
  try {
    await verify(token, jwtSecret, 'HS256');
    return true;
  } catch {
    return false;
  }
}

export async function requireAuth(c, next) {
  if (await isAuthenticated(c)) return next();
  return c.json({ error: 'Chưa đăng nhập' }, 401);
}

export function cookieOptions(c) {
  return {
    httpOnly: true,
    sameSite: 'Lax',
    secure: new URL(c.req.url).protocol === 'https:',
    path: '/',
  };
}
