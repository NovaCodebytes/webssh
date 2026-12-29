// Connexions SSH (terminal) et SFTP (fichiers).
const crypto = require('node:crypto');
const { Client } = require('ssh2');
const { rest, decrypt } = require('./db');

function connect(server) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    const secret = decrypt(server.secret);
    let failure = null;
    let saved = Promise.resolve();
    const options = {
      host: server.host, port: server.port, username: server.username,
      readyTimeout: 20000, keepaliveInterval: 15000, tryKeyboard: server.auth === 'password',
      // Empreinte mémorisée à la 1re connexion ; refus si elle change ensuite.
      hostVerifier: (key) => {
        const fp = 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
        if (!server.fingerprint) {
          server.fingerprint = fp;
          saved = rest(`servers?id=eq.${server.id}`, { method: 'PATCH', body: { fingerprint: fp } });
          saved.catch(() => {});
          return true;
        }
        if (server.fingerprint === fp) return true;
        failure = new Error(`L'empreinte du serveur a changé (${fp}). Connexion refusée. ` +
          'Si vous avez réinstallé le VPS, cliquez sur "Oublier l\'empreinte" dans Modifier.');
        return false;
      },
    };
    if (server.auth === 'key') {
      options.privateKey = secret.privateKey;
      if (secret.passphrase) options.passphrase = secret.passphrase;
    } else {
      options.password = secret.password;
    }
    conn.on('keyboard-interactive', (n, i, l, prompts, done) => done(prompts.map(() => secret.password)));
    conn.on('ready', () => saved.then(() => resolve(conn), (e) => { conn.end(); reject(e); }));
    conn.on('error', (e) => reject(failure || e));
    conn.on('close', () => reject(failure || new Error('Connexion fermée par le serveur')));
    try { conn.connect(options); } catch (e) { reject(e); }
  });
}

// Une connexion SFTP réutilisée par serveur, fermée après 5 min d'inactivité.
const pool = new Map();
function drop(id) {
  const entry = pool.get(id);
  if (!entry) return;
  pool.delete(id);
  clearTimeout(entry.timer);
  entry.promise.then(({ conn }) => conn.end()).catch(() => {});
}
function arm(id, entry) {
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => (entry.busy ? arm(id, entry) : drop(id)), 5 * 60 * 1000);
  entry.timer.unref();
}
async function withSftp(server, task) {
  let entry = pool.get(server.id);
  if (!entry) {
    entry = { busy: 0 };
    entry.promise = connect(server).then((conn) => new Promise((resolve, reject) => {
      conn.on('close', () => { if (pool.get(server.id) === entry) pool.delete(server.id); });
      conn.sftp((err, sftp) => (err ? (conn.end(), reject(err)) : resolve({ conn, sftp })));
    }));
    pool.set(server.id, entry);
    entry.promise.catch(() => { if (pool.get(server.id) === entry) pool.delete(server.id); });
  }
  entry.busy++;
  try {
    const { sftp } = await entry.promise;
    return await task(sftp);
  } finally {
    entry.busy--;
    arm(server.id, entry);
  }
}

// Terminal interactif relié à un WebSocket.
async function terminal(ws, server) {
  let stream = null;
  let size = { cols: 80, rows: 24 };
  let conn = null;
  const say = (type, data) => ws.readyState === 1 && ws.send(JSON.stringify({ type, data }));
  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'resize') {
      size = { cols: Number(msg.cols) || 80, rows: Number(msg.rows) || 24 };
      stream?.setWindow(size.rows, size.cols, 0, 0);
    } else if (msg.type === 'input' && typeof msg.data === 'string') {
      stream?.write(msg.data);
    }
  });
  ws.on('close', () => conn?.end());
  try {
    conn = await connect(server);
    if (ws.readyState !== 1) return conn.end();
    conn.shell({ term: 'xterm-256color', ...size }, (err, s) => {
      if (err) { say('error', err.message); return ws.close(); }
      stream = s;
      s.setWindow(size.rows, size.cols, 0, 0);
      const forward = (d) => ws.readyState === 1 && ws.send(d, { binary: true });
      s.on('data', forward);
      s.stderr.on('data', forward);
      s.on('close', () => { say('closed'); ws.close(); conn.end(); });
      say('ready');
    });
  } catch (e) {
    say('error', e.message);
    ws.close();
  }
}

module.exports = { withSftp, terminal, drop };
