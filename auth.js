// Comptes Supabase Auth et sessions par cookie.
const crypto = require('node:crypto');
const { supabase, rest } = require('./db');

const WEEK = 7 * 24 * 3600 * 1000;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
// Seules ces adresses peuvent entrer, même si quelqu'un d'autre crée un compte Supabase.
const ALLOWED = (process.env.ALLOWED_EMAILS || '').toLowerCase().split(',').map((e) => e.trim()).filter(Boolean);

async function login(email, password) {
  if (!ALLOWED.includes(email)) return null;
  try {
    const out = await supabase('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
    return { id: out.user.id, username: email };
  } catch (e) {
    if (e.supabaseStatus === 400) return null;
    throw e;
  }
}
async function createSession(user) {
  const token = crypto.randomBytes(32).toString('base64url');
  await rest(`sessions?expires=lt.${Date.now()}`, { method: 'DELETE' });
  await rest('sessions', { method: 'POST',
    body: { token: sha(token), user_id: user.id, email: user.username, expires: Date.now() + WEEK } });
  return token;
}
async function currentUser(req) {
  const m = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '');
  if (!m) return null;
  const [s] = await rest(`sessions?token=eq.${sha(m[1])}&expires=gt.${Date.now()}`);
  if (!s || !ALLOWED.includes(s.email)) return null;
  return { id: s.user_id, username: s.email, session: s.token };
}
const destroySession = (hashed) => rest(`sessions?token=eq.${hashed}`, { method: 'DELETE' });

// Anti force brute : 10 essais par adresse IP toutes les 15 minutes.
const attempts = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (attempts.get(ip) || []).filter((t) => now - t < 15 * 60 * 1000);
  list.push(now);
  attempts.set(ip, list);
  return list.length > 10;
}

module.exports = { login, createSession, currentUser, destroySession, tooMany,
  clearAttempts: (ip) => attempts.delete(ip), MAX_AGE: WEEK / 1000 };
