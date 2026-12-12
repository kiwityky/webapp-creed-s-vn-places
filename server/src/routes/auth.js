'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  COOKIE_NAME,
  TOKEN_TTL_SEC,
  passwordMatches,
  signToken,
  isAuthenticated,
  cookieOptions,
} = require('../lib/auth');

module.exports = function authRoutes({ password, jwtSecret, production }) {
  const router = express.Router();

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    handler: (req, res) =>
      res.status(429).json({ error: 'Đăng nhập sai quá nhiều lần, vui lòng thử lại sau 15 phút' }),
  });

  router.post('/login', loginLimiter, (req, res) => {
    const input = req.body && req.body.password;
    if (!passwordMatches(input, password)) {
      return res.status(401).json({ error: 'Sai mật khẩu' });
    }
    res.cookie(COOKIE_NAME, signToken(jwtSecret), {
      ...cookieOptions(req, production),
      maxAge: TOKEN_TTL_SEC * 1000,
    });
    res.json({ ok: true });
  });

  router.post('/logout', (req, res) => {
    res.clearCookie(COOKIE_NAME, cookieOptions(req, production));
    res.json({ ok: true });
  });

  router.get('/me', (req, res) => {
    res.json({ authenticated: isAuthenticated(req, jwtSecret) });
  });

  return router;
};
