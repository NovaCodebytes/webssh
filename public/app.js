const $ = (s) => document.querySelector(s);
let servers = [], current = null, cwd = '.', socket = null, term = null, fit = null, editing = null;

async function api(url, method = 'GET', data) {
  const res = await fetch(url, { method, headers: data ? { 'Content-Type': 'application/json' } : {},
    body: data ? JSON.stringify(data) : undefined });
  const out = await res.json();
  if (!res.ok) {
    if (res.status === 401 && !url.endsWith('/login')) showLogin();
    throw new Error(out.error);
  }
  return out;
}
// Construit les éléments avec textContent : les noms de fichiers ne sont jamais interprétés en HTML.
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/* Comptes */
async function showLogin() {
  closeTerminal();
  current = null;
  $('#app').hidden = true;
  $('#login').hidden = false;
}
async function sign() {
  const form = $('#login');
  if (!form.reportValidity()) return;
  try {
    await api('/api/login', 'POST', Object.fromEntries(new FormData(form)));
    form.reset();
    form.querySelector('.error').textContent = '';
    start();
  } catch (e) { form.querySelector('.error').textContent = e.message; }
}
$('#login').onsubmit = (e) => { e.preventDefault(); sign(); };
$('#logout').onclick = async () => { await api('/api/logout', 'POST'); location.reload(); };

async function start() {
  const me = await api('/api/me');
  if (!me.username) return showLogin();
  $('#login').hidden = true;
  $('#app').hidden = false;
  await loadServers();
}

/* Liste des serveurs */
async function loadServers() {
  servers = await api('/api/servers');
  if (current) current = servers.find((s) => s.id === current.id) || null;
  render();
}
function render() {
  const q = $('#search').value.toLowerCase();
  const shown = servers.filter((s) => (!$('#onlyFav').checked || s.favorite) &&
    `${s.name} ${s.host}`.toLowerCase().includes(q));
  $('#list').replaceChildren(...shown.map((s) => el('li', { className: current?.id === s.id ? 'active' : '' },
    el('button', { className: 'star' + (s.favorite ? ' on' : ''), textContent: s.favorite ? '★' : '☆',
      title: 'Favori', onclick: async () => { await api(`/api/servers/${s.id}/favorite`, 'POST'); loadServers(); } }),
    el('button', { className: 'name', onclick: () => select(s) }, s.name,
      el('small', { textContent: `${s.username}@${s.host}:${s.port}` })),
    el('button', { textContent: '✎', title: 'Modifier', onclick: () => openForm(s) }))));
  $('#title').textContent = current ? current.name : 'Choisissez un serveur';
  $('#tabTerm').disabled = $('#tabFiles').disabled = !current;
  if (!current) { closeTerminal(); $('#term').hidden = $('#files').hidden = true; }
}
$('#search').oninput = $('#onlyFav').onchange = render;

function select(server) {
  if (current?.id === server.id) return;
  closeTerminal();
  current = server;
  cwd = '.';
  $('#rows').replaceChildren();
  render();
  showTab('term');
}

/* Formulaire */
const form = $('#serverForm');
function syncAuth() {
  for (const l of form.querySelectorAll('[data-auth]')) l.hidden = l.dataset.auth !== form.auth.value;
}
form.auth.onchange = syncAuth;
function openForm(s) {
  editing = s || null;
  form.reset();
  if (s) for (const k of ['name', 'host', 'port', 'username', 'auth']) form.elements[k].value = s[k];
  form.querySelector('h2').textContent = s ? 'Modifier le serveur' : 'Nouveau serveur';
  form.querySelector('.hint').textContent = s
    ? `Laissez le secret vide pour le conserver. Empreinte : ${s.fingerprint || 'pas encore enregistrée'}` : '';
  form.querySelector('.error').textContent = '';
  $('#delete').hidden = $('#forget').hidden = !s;
  syncAuth();
  $('#dialog').showModal();
}
$('#add').onclick = () => openForm();
$('#cancel').onclick = () => $('#dialog').close();
async function formAction(fn) {
  try {
    await fn();
    $('#dialog').close();
    await loadServers();
  } catch (e) { form.querySelector('.error').textContent = e.message; }
}
form.onsubmit = (e) => {
  e.preventDefault();
  formAction(() => api('/api/servers' + (editing ? '/' + editing.id : ''), editing ? 'PUT' : 'POST',
    Object.fromEntries(new FormData(form))));
};
$('#delete').onclick = () => confirm(`Supprimer « ${editing.name} » ?`) &&
  formAction(() => api('/api/servers/' + editing.id, 'DELETE'));
$('#forget').onclick = () => confirm("Oublier l'empreinte ? Faites-le seulement si vous savez pourquoi elle a changé.") &&
  formAction(() => api(`/api/servers/${editing.id}/forget`, 'POST'));

/* Onglets et terminal */
function showTab(tab) {
  $('#term').hidden = tab !== 'term';
  $('#files').hidden = tab !== 'files';
  $('#tabTerm').classList.toggle('active', tab === 'term');
  $('#tabFiles').classList.toggle('active', tab === 'files');
  if (tab === 'files') return list(cwd);
  if (!term) openTerminal(); else { fit.fit(); term.focus(); }
}
$('#tabTerm').onclick = () => showTab('term');
$('#tabFiles').onclick = () => showTab('files');

function closeTerminal() {
  socket?.close();
  term?.dispose();
  socket = term = fit = null;
}
function openTerminal() {
  const t = new Terminal({ cursorBlink: true, fontSize: 14, fontFamily: 'Menlo, monospace' });
  fit = new FitAddon.FitAddon();
  t.loadAddon(fit);
  t.open($('#term'));
  fit.fit();
  const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/terminal/${current.id}`);
  ws.binaryType = 'arraybuffer';
  term = t;
  socket = ws;
  let ended = false;
  const send = (m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
  const note = (text) => t.write(`\r\n\x1b[33m${text}\x1b[0m\r\n`);
  t.write('Connexion en cours…\r\n');
  ws.onopen = () => send({ type: 'resize', cols: t.cols, rows: t.rows });
  ws.onmessage = (e) => {
    if (e.data instanceof ArrayBuffer) return t.write(new Uint8Array(e.data));
    const m = JSON.parse(e.data);
    if (m.type === 'ready') { loadServers(); t.focus(); }
    if (m.type === 'error') note('Erreur : ' + m.data);
    if (m.type === 'closed') note('Session terminée.');
  };
  ws.onclose = () => {
    if (socket !== ws || ended) return;
    ended = true;
    note('Déconnecté. Appuyez sur Entrée pour vous reconnecter.');
  };
  t.onData((data) => {
    if (!ended) return send({ type: 'input', data });
    if (data === '\r') { closeTerminal(); openTerminal(); }
  });
  t.onResize(({ cols, rows }) => send({ type: 'resize', cols, rows }));
}
new ResizeObserver(() => { if (fit && !$('#term').hidden) fit.fit(); }).observe($('#term'));

/* Fichiers */
const filesUrl = (action, path, id = current.id) =>
  `/api/servers/${id}/files/${action}` + (path === undefined ? '' : '?path=' + encodeURIComponent(path));
const join = (name) => cwd.replace(/\/$/, '') + '/' + name;
const size = (n) => n < 1024 ? n + ' o' : n < 1048576 ? (n / 1024).toFixed(1) + ' Ko' :
  n < 1073741824 ? (n / 1048576).toFixed(1) + ' Mo' : (n / 1073741824).toFixed(2) + ' Go';
const status = (text, error) => { $('#status').textContent = text; $('#status').className = error ? 'error' : 'hint'; };

async function list(path) {
  const id = current.id;
  status('Chargement…');
  try {
    const out = await api(filesUrl('list', path));
    if (current?.id !== id) return;
    cwd = out.path;
    $('#path').value = cwd;
    $('#rows').replaceChildren(...out.entries.map(row));
    status(out.entries.length ? '' : 'Dossier vide');
  } catch (e) { status(e.message, true); }
}
function row(f) {
  const full = join(f.name);
  const download = () => { location.href = filesUrl('download', full); };
  return el('tr', {},
    el('td', {}, el('button', { className: 'entry', textContent: `${f.dir ? '📁' : '📄'} ${f.name}${f.link ? ' ↗' : ''}`,
      onclick: () => f.dir ? list(full) : edit(full) })),
    el('td', { textContent: f.dir ? '' : size(f.size) }),
    el('td', { textContent: new Date(f.mtime * 1000).toLocaleString('fr-FR') }),
    el('td', { textContent: f.mode }),
    el('td', { className: 'act' },
      ...(f.dir ? [] : [el('button', { textContent: 'Modifier', onclick: () => edit(full) }),
        el('button', { textContent: 'Télécharger', onclick: download })]),
      el('button', { textContent: 'Renommer', onclick: () => {
        const name = prompt('Nouveau nom', f.name);
        if (name && name !== f.name) change('rename', { path: full, to: join(name) });
      } }),
      el('button', { textContent: 'Supprimer', className: 'danger', onclick: () => {
        // Un lien se supprime comme un fichier, même s'il pointe vers un dossier.
        if (confirm(`Supprimer ${f.name} ?`)) change('delete', { path: full, dir: f.dir && !f.link });
      } })));
}
/* Éditeur */
let opened = null; // { id, path, saved, crlf }
const note = (text, error) => { $('#editorStatus').textContent = text; $('#editorStatus').className = error ? 'error' : 'hint'; };
const dirty = () => opened && $('#editorText').value !== opened.saved;

async function edit(path) {
  const id = current.id;
  status('Ouverture…');
  try {
    const { content } = await api(filesUrl('read', path, id));
    if (current?.id !== id) return;
    // La zone de texte ne garde que des fins de ligne LF : on retient le format d'origine.
    $('#editorText').value = content;
    opened = { id, path, saved: $('#editorText').value, crlf: content.includes('\r\n') };
    $('#editorName').textContent = path;
    note('');
    status('');
    $('#editor').showModal();
    $('#editorText').setSelectionRange(0, 0);
    $('#editorText').scrollTop = 0;
  } catch (e) { status(e.message, true); }
}
async function save() {
  const file = opened, text = $('#editorText').value;
  if (!file || $('#editorSave').disabled) return;
  $('#editorSave').disabled = true;
  note('Enregistrement…');
  try {
    const res = await fetch(filesUrl('upload', file.path, file.id),
      { method: 'PUT', body: file.crlf ? text.replace(/\n/g, '\r\n') : text });
    if (!res.ok) throw new Error((await res.json()).error);
    file.saved = text;
    note('Enregistré');
    if (current?.id === file.id) await list(cwd);
  } catch (e) { note('Échec : ' + e.message, true); }
  $('#editorSave').disabled = false;
}
function closeEditor() {
  if (dirty() && !confirm('Fermer sans enregistrer les modifications ?')) return;
  opened = null;
  $('#editor').close();
}
$('#editorSave').onclick = save;
$('#editorClose').onclick = closeEditor;
$('#editor').oncancel = (e) => { e.preventDefault(); closeEditor(); };
$('#editor').onkeydown = (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
};
window.onbeforeunload = (e) => { if (dirty()) e.preventDefault(); };

async function change(action, data) {
  try {
    await api(filesUrl(action), 'POST', data);
    await list(cwd);
  } catch (e) { status(e.message, true); }
}
$('#up').onclick = () => list(cwd.replace(/\/[^/]*\/?$/, '') || '/');
$('#refresh').onclick = () => list(cwd);
$('#path').onkeydown = (e) => { if (e.key === 'Enter') list($('#path').value); };
$('#mkdir').onclick = () => {
  const name = prompt('Nom du dossier');
  if (name) change('mkdir', { path: join(name) });
};
$('#upload').onchange = async (e) => {
  const id = current.id, dir = cwd, picked = [...e.target.files];
  const existing = new Set([...document.querySelectorAll('.entry')].map((b) => b.textContent.replace(/^\S+ /, '')));
  e.target.value = '';
  try {
    for (const file of picked) {
      if (existing.has(file.name) && !confirm(`Remplacer ${file.name} ?`)) continue;
      status(`Envoi de ${file.name}…`);
      const res = await fetch(filesUrl('upload', dir.replace(/\/$/, '') + '/' + file.name, id), { method: 'PUT', body: file });
      if (!res.ok) throw new Error((await res.json()).error);
    }
    if (current?.id === id) await list(cwd);
  } catch (err) { status('Échec de l\'envoi : ' + err.message, true); }
};

start();
