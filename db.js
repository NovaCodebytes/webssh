// Base de données Supabase (API REST) et chiffrement des secrets.
const crypto = require('node:crypto');

const { SUPABASE_URL, SUPABASE_SECRET_KEY, MASTER_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) throw new Error('SUPABASE_URL et SUPABASE_SECRET_KEY sont obligatoires');
if (!MASTER_KEY || MASTER_KEY.length < 32) throw new Error('MASTER_KEY doit faire au moins 32 caractères');
const BASE = SUPABASE_URL.replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
const KEY = crypto.createHash('sha256').update(MASTER_KEY).digest();

async function supabase(path, { method = 'GET', body } = {}) {
  const headers = { apikey: SUPABASE_SECRET_KEY, 'Content-Type': 'application/json' };
  // Les anciennes clés "service_role" (eyJ…) doivent aussi être envoyées ainsi.
  if (SUPABASE_SECRET_KEY.startsWith('eyJ')) headers.Authorization = `Bearer ${SUPABASE_SECRET_KEY}`;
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
const rest = (path, options) => supabase('/rest/v1/' + path, options);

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

module.exports = { supabase, rest, encrypt, decrypt };
