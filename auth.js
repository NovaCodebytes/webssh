// Comptes Supabase Auth et sessions par cookie.
const crypto = require('node:crypto');
const { supabase } = require('./db');

const WEEK = 7 * 24 * 3600 * 1000;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
// Seules ces adresses peuvent entrer, même si quelqu'un d'autre crée un compte Supabase.
const ALLOWED = (process.env.ALLOWED_EMAILS || '').toLowerCase().split(',').map((e) => e.trim()).filter(Boolean);
// Sessions gardées en mémoire : après un redémarrage du site, il faut se reconnecter.
const sessions = new Map();

const grant = (type, body) => supabase('/auth/v1/token?grant_type=' + type, { method: 'POST', body });
function store(session, out) {
  session.access = out.access_token;
  session.refresh = out.refresh_token;
  session.renewAt = Date.now() + (out.expires_in - 60) * 1000;
}

async function login(email, password) {
  if (!ALLOWED.includes(email)) return null;
  try {
    const out = await grant('password', { email, password });
    const session = { id: out.user.id, username: email, expires: Date.now() + WEEK };
    store(session, out);
    return session;
  } catch (e) {
    if (e.supabaseStatus === 400) return null;
    throw e;
  }
}
function createSession(session) {
  for (const [k, s] of sessions) if (s.expires < Date.now()) sessions.delete(k);
  const token = crypto.randomBytes(32).toString('base64url');
  session.session = sha(token);
  sessions.set(session.session, session);
  return token;
}
async function currentUser(req) {
  const m = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '');
  const session = m && sessions.get(sha(m[1]));
  if (!session || session.expires < Date.now()) return null;
  if (Date.now() > session.renewAt) {
    // Un seul renouvellement à la fois.
    session.renewing ||= grant('refresh_token', { refresh_token: session.refresh })
      .then((out) => store(session, out))
      .finally(() => { session.renewing = null; });
    try { await session.renewing; }
    catch (e) {
      if (e.supabaseStatus !== 400) throw e;
      sessions.delete(session.session);
      return null;
    }
  }
  return session;
}
const destroySession = (hashed) => sessions.delete(hashed);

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
