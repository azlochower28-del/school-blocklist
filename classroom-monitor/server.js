const express = require('express');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 3000;
const ROOM_CODE = process.env.ROOM_CODE || '';
const TEACHER_PASSWORD = process.env.TEACHER_PASSWORD || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'school-data.json');
const TOKEN_SECRET = process.env.TOKEN_SECRET || ADMIN_PASSWORD;

if (!ADMIN_PASSWORD || !TOKEN_SECRET) {
  console.error('Set ADMIN_PASSWORD and TOKEN_SECRET environment variables.');
  process.exit(1);
}

app.use(express.json({ limit: '256kb' }));
app.use(express.static(path.join(__dirname, 'public')));

let store = { classes: [], blocklists: [{ id: 'default', name: 'Default', sites: [] }] };
function loadStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (parsed && Array.isArray(parsed.classes) && Array.isArray(parsed.blocklists)) store = parsed;
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('Could not read school data:', error.message);
  }
}
function saveStore() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const temp = DATA_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(store, null, 2));
  fs.renameSync(temp, DATA_FILE);
}
loadStore();

function normalizeDomain(value) {
  let s = String(value || '').trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}
function cleanSites(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(normalizeDomain).filter(Boolean))].slice(0, 5000);
}
function makeCode() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}
function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  return body + '.' + sig;
}
function validToken(token) {
  if (!token || !token.includes('.')) return false;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest();
  let actual;
  try { actual = Buffer.from(sig, 'base64url'); } catch { return false; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return false;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    return payload.exp > Date.now();
  } catch { return false; }
}
function requireAdmin(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!validToken(token)) return res.status(401).json({ error: 'Please sign in again.' });
  next();
}

app.get('/health', (_req, res) => res.json({ ok: true }));
app.post('/api/admin/login', (req, res) => {
  const supplied = String(req.body?.password || '');
  const a = Buffer.from(supplied), b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Incorrect admin password.' });
  res.json({ token: signToken({ exp: Date.now() + 8 * 60 * 60 * 1000 }) });
});
app.get('/api/admin/data', requireAdmin, (_req, res) => {
  res.json({ classes: store.classes, blocklists: store.blocklists });
});
app.post('/api/admin/blocklists', requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Enter a blocklist name.' });
  const item = { id: crypto.randomUUID(), name, sites: cleanSites(req.body?.sites), updatedAt: new Date().toISOString() };
  store.blocklists.push(item); saveStore(); res.status(201).json(item);
});
app.put('/api/admin/blocklists/:id', requireAdmin, (req, res) => {
  const item = store.blocklists.find(x => x.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Blocklist not found.' });
  const name = String(req.body?.name || item.name).trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Enter a blocklist name.' });
  item.name = name; item.sites = cleanSites(req.body?.sites); item.updatedAt = new Date().toISOString();
  saveStore(); res.json(item);
});
app.delete('/api/admin/blocklists/:id', requireAdmin, (req, res) => {
  if (req.params.id === 'default') return res.status(400).json({ error: 'The default blocklist cannot be deleted.' });
  if (store.classes.some(c => c.blocklistId === req.params.id)) return res.status(409).json({ error: 'Move classes to another blocklist before deleting this one.' });
  store.blocklists = store.blocklists.filter(x => x.id !== req.params.id); saveStore(); res.json({ ok: true });
});
app.post('/api/admin/classes', requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const blocklistId = String(req.body?.blocklistId || 'default');
  if (!name) return res.status(400).json({ error: 'Enter a class name.' });
  if (!store.blocklists.some(x => x.id === blocklistId)) return res.status(400).json({ error: 'Choose a valid blocklist.' });
  let code; do { code = makeCode(); } while (store.classes.some(c => c.code === code));
  const item = { id: crypto.randomUUID(), name, code, blocklistId, createdAt: new Date().toISOString() };
  store.classes.push(item); saveStore(); res.status(201).json(item);
});
app.put('/api/admin/classes/:id', requireAdmin, (req, res) => {
  const item = store.classes.find(x => x.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Class not found.' });
  const name = String(req.body?.name || item.name).trim().slice(0, 60);
  const blocklistId = String(req.body?.blocklistId || item.blocklistId);
  if (!name || !store.blocklists.some(x => x.id === blocklistId)) return res.status(400).json({ error: 'Enter a class name and choose a valid blocklist.' });
  item.name = name; item.blocklistId = blocklistId; saveStore(); res.json(item);
});
app.delete('/api/admin/classes/:id', requireAdmin, (req, res) => {
  store.classes = store.classes.filter(x => x.id !== req.params.id); saveStore(); res.json({ ok: true });
});
app.get('/api/student/blocklist', (req, res) => {
  const code = String(req.query.code || '').trim().toUpperCase();
  const room = store.classes.find(c => c.code === code);
  if (!room) return res.status(404).json({ error: 'Class code not found.' });
  const list = store.blocklists.find(x => x.id === room.blocklistId);
  if (!list) return res.status(404).json({ error: 'The class blocklist is unavailable.' });
  res.set('Cache-Control', 'no-store');
  res.json({ className: room.name, blocklistId: list.id, version: list.updatedAt || '1', sites: list.sites });
});

const clients = new Map();
const rooms = new Map();
function send(ws, data) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function roomMap(room) { if (!rooms.has(room)) rooms.set(room, new Map()); return rooms.get(room); }
function validRoom(room) { return room === ROOM_CODE || store.classes.some(c => c.code === room); }
function sendRoster(room) {
  const roster = [...(rooms.get(room)?.values() || [])]
    .map(ws => clients.get(ws)).filter(x => x && x.role === 'student')
    .map(x => ({ id: x.id, name: x.name, sharing: x.sharing === true, locked: x.locked === true }));
  for (const ws of rooms.get(room)?.values() || []) if (clients.get(ws)?.role === 'teacher') send(ws, { type: 'roster', students: roster });
}
wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    const c = clients.get(ws);
    if (m.type === 'join') {
      const room = String(m.room || '').trim().toUpperCase();
      if (!validRoom(room) || !['teacher','student'].includes(m.role)) return send(ws, {type:'error', message:'Invalid classroom code or role.'});
      if (m.role === 'teacher' && (!TEACHER_PASSWORD || m.password !== TEACHER_PASSWORD)) return send(ws, {type:'error', message:'Teacher password is incorrect.'});
      const id = crypto.randomUUID();
      const info = { id, role:m.role, name: m.role === 'teacher' ? 'Teacher' : String(m.name || 'Student').slice(0,40), room, sharing:false, locked:false };
      clients.set(ws, info); roomMap(room).set(id, ws);
      send(ws, {type:'joined', id, role:info.role}); sendRoster(room);
      return;
    }
    if (!c) return;
    if (m.type === 'share-state' && c.role === 'student') { c.sharing = !!m.sharing; sendRoster(c.room); return; }
    if (m.type === 'classroom-lock' && c.role === 'teacher' && typeof m.to === 'string') {
      const target = rooms.get(c.room)?.get(m.to);
      if (!target || clients.get(target)?.role !== 'student') return;
      const locked = !!m.locked;
      clients.get(target).locked = locked;
      send(target, { type: 'classroom-lock', locked, message: String(m.message || '').slice(0,160) });
      sendRoster(c.room);
      return;
    }
    if (m.type === 'signal' && typeof m.to === 'string') {
      const target = rooms.get(c.room)?.get(m.to);
      if (!target) return send(ws, {type:'error', message:'That participant is no longer connected.'});
      const targetInfo = clients.get(target);
      if (c.role === 'teacher' && targetInfo?.role !== 'student') return;
      if (c.role === 'student' && targetInfo?.role !== 'teacher') return;
      send(target, {type:'signal', from:c.id, fromName:c.name, payload:m.payload});
    }
  });
  ws.on('close', () => {
    const c = clients.get(ws); if (!c) return;
    rooms.get(c.room)?.delete(c.id); clients.delete(ws); sendRoster(c.room);
    if (rooms.get(c.room)?.size === 0) rooms.delete(c.room);
  });
});
server.listen(PORT, () => console.log(`Classroom monitor listening on ${PORT}`));
