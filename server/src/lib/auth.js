'use strict';

const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');

const COOKIE_NAME = 'token';
const TOKEN_TTL_SEC = 30 * 24 * 60 * 60;

function sha256(s) {
  return crypto.createHash('sha256').update(String(s), 'utf8').digest();
}

function passwordMatches(input, expected) {
  if (typeof input !== 'string') return false;
  return crypto.timingSafeEqual(sha256(input), sha256(expected));
}

function signToken(secret) {
  return jwt.sign({ sub: 'owner' }, secret, { expiresIn: TOKEN_TTL_SEC, algorithm: 'HS256' });
}

function isAuthenticated(req, secret) {
  const token = req.cookies && req.cookies[COOKIE_NAME];
  if (!token) return false;
  try {
    jwt.verify(token, secret, { algorithms: ['HS256'] });
    return true;
  } catch {
    return false;
  }
}

function requireAuth(secret) {
  return (req, res, next) => {
    if (isAuthenticated(req, secret)) return next();
    res.status(401).json({ error: 'Chưa đăng nhập' });
  };
}

function cookieOptions(req, production) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: Boolean(production && req.secure),
    path: '/',
  };
}

module.exports = {
  COOKIE_NAME,
  TOKEN_TTL_SEC,
  passwordMatches,
  signToken,
  isAuthenticated,
  requireAuth,
  cookieOptions,
};
