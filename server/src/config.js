'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SERVER_DIR = path.join(__dirname, '..');
const REPO_ROOT = path.join(SERVER_DIR, '..');

function loadEnvFiles() {
  const dotenv = require('dotenv');
  // server/.env wins over repo-root .env; real env vars win over both.
  for (const file of [path.join(SERVER_DIR, '.env'), path.join(REPO_ROOT, '.env')]) {
    if (fs.existsSync(file)) dotenv.config({ path: file, quiet: true });
  }
}

function ensureJwtSecret(dataDir, fromEnv) {
  if (fromEnv) return fromEnv;
  const file = path.join(dataDir, '.jwt_secret');
  if (fs.existsSync(file)) {
    const s = fs.readFileSync(file, 'utf8').trim();
    if (s) return s;
  }
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret + '\n', { mode: 0o600 });
  return secret;
}

function loadConfig(env = process.env) {
  const password = env.APP_PASSWORD;
  if (!password) {
    const err = new Error(
      'APP_PASSWORD chưa được đặt. Hãy đặt biến môi trường APP_PASSWORD (hoặc thêm vào file .env) rồi chạy lại.'
    );
    err.code = 'NO_PASSWORD';
    throw err;
  }
  const dataDir = path.resolve(SERVER_DIR, env.DATA_DIR || path.join('..', 'data'));
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });

  return {
    port: Number(env.PORT) || 3000,
    dataDir,
    password,
    jwtSecret: ensureJwtSecret(dataDir, env.JWT_SECRET),
    production: env.NODE_ENV === 'production',
    clientDist: path.join(REPO_ROOT, 'client', 'dist'),
  };
}

module.exports = { loadConfig, loadEnvFiles, ensureJwtSecret, SERVER_DIR, REPO_ROOT };
