// Base de données Supabase (API REST) et chiffrement des secrets.
const crypto = require('node:crypto');
const { AsyncLocalStorage } = require('node:async_hooks');

const { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, MASTER_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) throw new Error('SUPABASE_URL et SUPABASE_PUBLISHABLE_KEY sont obligatoires');
if (!MASTER_KEY || MASTER_KEY.length < 32) throw new Error('MASTER_KEY doit faire au moins 32 caractères');
const BASE = SUPABASE_URL.replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const KEY = crypto.createHash('sha256').update(MASTER_KEY).digest();

// Jeton de l'utilisateur connecté : Supabase (RLS) ne lui montre que ses propres lignes.
const context = new AsyncLocalStorage();

async function supabase(path, { method = 'GET', body } = {}) {
  const headers = { apikey: SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' };
  const session = context.getStore();
  if (session) headers.Authorization = `Bearer ${session.access}`;
  const res = await fetch(BASE + path, {
    method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  if (!res.ok) {
    throw Object.assign(new Error('Erreur Supabase (voir les logs du serveur)'),
      { supabaseStatus: res.status, detail: text });
  }
  return text ? JSON.parse(text) : null;
}
const rest = (path, options) => supabase('/rest/v1/webssh_' + path, options);

// AES-256-GCM : chiffre les mots de passe et clés SSH avant de les envoyer à Supabase.
function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}
function decrypt(str) {
  const b = Buffer.from(str, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
}

module.exports = { context, supabase, rest, encrypt, decrypt };
