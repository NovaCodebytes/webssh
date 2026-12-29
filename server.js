const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { promisify } = require('node:util');
const { WebSocketServer } = require('ws');
const { context, rest, encrypt } = require('./db');
const auth = require('./auth');
const ssh = require('./ssh');

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const SECURE = process.env.COOKIE_SECURE === '1';

const mod = (p) => path.join(__dirname, 'node_modules', p);
const pub = (p) => path.join(__dirname, 'public', p);
const FILES = {
  '/': [pub('index.html'), 'text/html; charset=utf-8'],
  '/app.js': [pub('app.js'), 'text/javascript'],
  '/style.css': [pub('style.css'), 'text/css'],
  '/xterm.js': [mod('@xterm/xterm/lib/xterm.js'), 'text/javascript'],
  '/xterm.css': [mod('@xterm/xterm/css/xterm.css'), 'text/css'],
  '/addon-fit.js': [mod('@xterm/addon-fit/lib/addon-fit.js'), 'text/javascript'],
};

const MAX_EDIT = 1024 * 1024;
const fail = (status, message) => Object.assign(new Error(message), { status });
const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
async function body(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 100_000) throw fail(413, 'Requête trop volumineuse');
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString() || '{}') || {}; }
  catch { throw fail(400, 'JSON invalide'); }
}
// Refuse les requêtes venant d'un autre site (protection CSRF).
function sameOrigin(req) {
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}
const setCookie = (res, value, maxAge) => res.setHeader('Set-Cookie',
  `sid=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${SECURE ? '; Secure' : ''}`);

async function ownServer(user, id) {
  const [row] = await rest(`servers?id=eq.${Number(id)}&user_id=eq.${user.id}`);
  if (!row) throw fail(404, 'Serveur introuvable');
  return row;
}
const publicServer = ({ secret, user_id, ...s }) => s;

function validate(b, previous) {
  const s = {
    name: String(b.name || '').trim(), host: String(b.host || '').trim(),
    port: Number(b.port || 22), username: String(b.username || '').trim(),
    auth: b.auth === 'key' ? 'key' : 'password',
  };
  if (!s.name || !s.host || !s.username) throw fail(400, 'Nom, adresse et utilisateur sont obligatoires');
  if (!Number.isInteger(s.port) || s.port < 1 || s.port > 65535) throw fail(400, 'Port invalide');
  const given = s.auth === 'key' ? b.privateKey : b.password;
  if (given) {
    s.secret = encrypt(s.auth === 'key'
      ? { privateKey: String(b.privateKey), passphrase: String(b.passphrase || '') }
      : { password: String(b.password) });
  } else if (previous && previous.auth === s.auth) {
    // Un secret enregistré n'est jamais renvoyé vers une autre destination.
    if (previous.host !== s.host || previous.port !== s.port || previous.username !== s.username)
      throw fail(400, 'Adresse ou utilisateur modifié : saisissez à nouveau le mot de passe ou la clé');
    s.secret = previous.secret;
  } else {
    throw fail(400, s.auth === 'key' ? 'Clé privée manquante' : 'Mot de passe manquant');
  }
  return s;
}

async function files(req, res, url, server, action) {
  const target = url.searchParams.get('path') || '.';
  await ssh.withSftp(server, async (sftp) => {
    const call = (name, ...args) => promisify(sftp[name]).apply(sftp, args);

    if (req.method === 'GET' && action === 'list') {
      const dir = await call('realpath', target);
      const list = await call('readdir', dir);
      const entries = await Promise.all(list.map(async (f) => {
        const type = f.attrs.mode & 0o170000;
        let isDir = type === 0o040000;
        const link = type === 0o120000;
        if (link) {
          try { isDir = ((await call('stat', path.posix.join(dir, f.filename))).mode & 0o170000) === 0o040000; }
          catch { /* lien cassé */ }
        }
        return { name: f.filename, dir: isDir, link, size: f.attrs.size, mtime: f.attrs.mtime,
          mode: (f.attrs.mode & 0o7777).toString(8) };
      }));
      entries.sort((a, b) => b.dir - a.dir || a.name.localeCompare(b.name));
      return json(res, 200, { path: dir, entries });
    }
    if (req.method === 'GET' && action === 'download') {
      const stats = await call('stat', target);
      if ((stats.mode & 0o170000) !== 0o100000) throw fail(400, "Ce n'est pas un fichier");
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream', 'Content-Length': stats.size,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.posix.basename(target))}`,
      });
      // Les fichiers vides n'ont rien à lire.
      return stats.size ? pipeline(sftp.createReadStream(target, { end: stats.size - 1 }), res) : res.end();
    }
    if (req.method === 'GET' && action === 'read') {
      const stats = await call('stat', target);
      if ((stats.mode & 0o170000) !== 0o100000) throw fail(400, "Ce n'est pas un fichier");
      if (stats.size > MAX_EDIT) throw fail(413, 'Fichier trop gros pour l\'éditeur (1 Mo maximum)');
      const chunks = [];
      let size = 0;
      // Lit jusqu'à la fin : certains fichiers (/proc…) annoncent une taille de 0.
      for await (const chunk of sftp.createReadStream(target)) {
        size += chunk.length;
        if (size > MAX_EDIT) throw fail(413, 'Fichier trop gros pour l\'éditeur (1 Mo maximum)');
        chunks.push(chunk);
      }
      const data = Buffer.concat(chunks);
      let content;
      try {
        if (data.includes(0)) throw new Error('binaire');
        content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data);
      } catch { throw fail(415, "Ce fichier n'est pas du texte : téléchargez-le"); }
      return json(res, 200, { content });
    }
    if (req.method === 'PUT' && action === 'upload') {
      // Sans ceci, la bibliothèque SSH remplacerait les droits du fichier par 666.
      let mode = 0o644;
      try { mode = (await call('stat', target)).mode & 0o7777; }
      catch (e) { if (e.code !== 2) throw e; }
      await pipeline(req, sftp.createWriteStream(target, { mode }));
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST') {
      const b = await body(req);
      if (typeof b.path !== 'string' || !b.path) throw fail(400, 'Chemin manquant');
      if (action === 'mkdir') await call('mkdir', b.path);
      else if (action === 'rename' && typeof b.to === 'string' && b.to) await call('rename', b.path, b.to);
      else if (action === 'delete') await call(b.dir ? 'rmdir' : 'unlink', b.path);
      else throw fail(404, 'Action inconnue');
      return json(res, 200, { ok: true });
    }
    throw fail(404, 'Action inconnue');
  });
}

async function api(req, res, url) {
  const route = `${req.method} ${url.pathname}`;
  if (req.method !== 'GET' && !sameOrigin(req)) throw fail(403, 'Origine refusée');

  if (route === 'POST /api/login') {
    const forwarded = process.env.TRUST_PROXY === '1' &&
      (req.headers['cf-connecting-ip'] || req.headers['x-forwarded-for']);
    const ip = forwarded ? forwarded.split(',').pop().trim() : req.socket.remoteAddress;
    if (auth.tooMany(ip)) throw fail(429, 'Trop d\'essais, réessayez dans 15 minutes');
    const b = await body(req);
    const user = await auth.login(String(b.username || '').trim().toLowerCase(), String(b.password || ''));
    if (!user) throw fail(401, 'E-mail ou mot de passe incorrect');
    auth.clearAttempts(ip);
    setCookie(res, auth.createSession(user), auth.MAX_AGE);
    return json(res, 200, { username: user.username });
  }

  const user = await auth.currentUser(req);
  if (route === 'GET /api/me') return json(res, 200, { username: user?.username || null });
  if (!user) throw fail(401, 'Non connecté');

  if (route === 'POST /api/logout') {
    auth.destroySession(user.session);
    for (const ws of wss.clients) if (ws.session === user.session) ws.close();
    setCookie(res, '', 0);
    return json(res, 200, { ok: true });
  }
  context.enterWith(user);
  if (route === 'GET /api/servers') {
    const rows = await rest(`servers?user_id=eq.${user.id}`);
    rows.sort((a, b) => b.favorite - a.favorite || a.name.localeCompare(b.name));
    return json(res, 200, rows.map(publicServer));
  }
  if (route === 'POST /api/servers') {
    const s = validate(await body(req));
    await rest('servers', { method: 'POST', body: { ...s, user_id: user.id } });
    return json(res, 201, { ok: true });
  }

  const m = /^\/api\/servers\/(\d+)(?:\/(favorite|forget|files\/(\w+)))?$/.exec(url.pathname);
  if (!m) throw fail(404, 'Introuvable');
  const server = await ownServer(user, m[1]);
  if (m[3]) return files(req, res, url, server, m[3]);
  const row = `servers?id=eq.${server.id}&user_id=eq.${user.id}`;
  const patch = (changes) => rest(row, { method: 'PATCH', body: changes });
  if (req.method === 'POST' && m[2] === 'favorite') {
    await patch({ favorite: !server.favorite });
  } else if (req.method === 'POST' && m[2] === 'forget') {
    await patch({ fingerprint: null });
    ssh.drop(server.id);
  } else if (req.method === 'PUT' && !m[2]) {
    const s = validate(await body(req), server);
    const moved = s.host !== server.host || s.port !== server.port;
    await patch({ ...s, fingerprint: moved ? null : server.fingerprint });
    ssh.drop(server.id);
  } else if (req.method === 'DELETE' && !m[2]) {
    await rest(row, { method: 'DELETE' });
    ssh.drop(server.id);
  } else {
    throw fail(405, 'Méthode non autorisée');
  }
  return json(res, 200, { ok: true });
}

const httpServer = http.createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy',
    "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await context.run(null, () => api(req, res, url));
    const file = req.method === 'GET' && FILES[url.pathname];
    if (!file) throw fail(404, 'Introuvable');
    const data = await fs.promises.readFile(file[0]);
    res.writeHead(200, { 'Content-Type': file[1] });
    res.end(data);
  } catch (e) {
    if (res.headersSent) return res.destroy();
    // Codes SFTP : 2 = introuvable, 3 = permission refusée, 4 = échec.
    const sftpMessage = { 2: 'Fichier introuvable', 3: 'Permission refusée',
      4: 'Opération refusée par le serveur (dossier non vide ? nom déjà pris ?)' }[e.code];
    if (e.detail) console.error('Supabase', e.supabaseStatus, e.detail);
    json(res, e.status || 502, { error: sftpMessage || e.message });
  }
});
// Les gros envois de fichiers peuvent durer plus de 5 minutes.
httpServer.requestTimeout = 0;

const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
httpServer.on('upgrade', (req, socket, head) => context.run(null, async () => {
  socket.on('error', () => {});
  try {
    const m = /^\/terminal\/(\d+)$/.exec(req.url);
    const user = sameOrigin(req) && await auth.currentUser(req);
    if (!m || !user) return socket.destroy();
    context.enterWith(user);
    const server = await ownServer(user, m[1]);
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.session = user.session;
      ws.on('error', () => {});
      ssh.terminal(ws, server);
    });
  } catch {
    socket.destroy();
  }
}));

httpServer.listen(PORT, HOST, () => console.log(`WebSSH prêt : http://localhost:${PORT}`));
