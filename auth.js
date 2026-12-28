// Comptes, mots de passe (scrypt) et sessions par cookie.
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { db } = require('./db');

const scrypt = promisify(crypto.scrypt);
const WEEK = 7 * 24 * 3600 * 1000;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + (await scrypt(pw, salt, 64)).toString('hex');
}
async function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  const test = await scrypt(pw, Buffer.from(salt, 'hex'), 64);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
  db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha(token), userId, Date.now() + WEEK);
  return token;
}
function readToken(req) {
  const m = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '');
  return m ? m[1] : null;
}
function currentUser(req) {
  const token = readToken(req);
  if (!token) return null;
  return db.prepare(`SELECT u.id, u.username, s.token AS session FROM sessions s
    JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires > ?`)
    .get(sha(token), Date.now()) || null;
}
const destroySession = (hashed) => db.prepare('DELETE FROM sessions WHERE token = ?').run(hashed);

// Anti force brute : 10 essais par adresse IP toutes les 15 minutes.
const attempts = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  list.push(now);
  attempts.set(ip, list);
  return list.length > 10;
}

module.exports = { hashPassword, checkPassword, createSession, currentUser, destroySession, tooMany,
  clearAttempts: (ip) => attempts.delete(ip), MAX_AGE: WEEK / 1000 };
