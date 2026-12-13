const express = require('express');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const crypto = require('crypto');
const { Pool } = require('pg');

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 3000;
const ROOM_CODE = process.env.ROOM_CODE || '';
const TEACHER_PASSWORD = process.env.TEACHER_PASSWORD || '';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const TOKEN_SECRET = process.env.TOKEN_SECRET || '';

if (!process.env.DATABASE_URL || !ADMIN_PASSWORD || !TOKEN_SECRET) {
  console.error('Set DATABASE_URL, ADMIN_PASSWORD, and TOKEN_SECRET environment variables.');
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000
});

app.use(express.json({ limit: '256kb' }));
app.use(express.static(require('path').join(__dirname, 'public')));

async function initDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS blocklists (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sites JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS classes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      code TEXT NOT NULL UNIQUE,
      blocklist_id TEXT NOT NULL REFERENCES blocklists(id),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
  await pool.query(
    "INSERT INTO blocklists (id, name, sites) VALUES ('default', 'Default', '[]'::jsonb) ON CONFLICT (id) DO NOTHING"
  );
}

function normalizeDomain(value) {
  let s = String(value || '').trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}
function cleanSites(values) {
  return [...new Set((Array.isArray(values) ? values : []).map(normalizeDomain).filter(Boolean))].slice(0, 5000);
}
function makeCode() { return crypto.randomBytes(4).toString('hex').toUpperCase(); }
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
  try { return JSON.parse(Buffer.from(body, 'base64url').toString()).exp > Date.now(); }
  catch { return false; }
}
function requireAdmin(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!validToken(token)) return res.status(401).json({ error: 'Please sign in again.' });
  next();
}
function mapBlocklist(row) {
  return { id: row.id, name: row.name, sites: row.sites || [], updatedAt: new Date(row.updated_at).toISOString() };
}
function mapClass(row) {
  return { id: row.id, name: row.name, code: row.code, blocklistId: row.blocklist_id, createdAt: new Date(row.created_at).toISOString() };
}

app.get('/health', async (_req, res) => {
  try { await pool.query('SELECT 1'); res.json({ ok: true, database: 'connected' }); }
  catch (e) { res.status(503).json({ ok: false, database: 'unavailable' }); }
});
app.post('/api/admin/login', (req, res) => {
  const supplied = String(req.body?.password || '');
  const a = Buffer.from(supplied), b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return res.status(401).json({ error: 'Incorrect admin password.' });
  res.json({ token: signToken({ exp: Date.now() + 8 * 60 * 60 * 1000 }) });
});
app.get('/api/admin/data', requireAdmin, async (_req, res) => {
  try {
    const [classes, blocklists] = await Promise.all([
      pool.query('SELECT * FROM classes ORDER BY created_at DESC'),
      pool.query('SELECT * FROM blocklists ORDER BY name')
    ]);
    res.json({ classes: classes.rows.map(mapClass), blocklists: blocklists.rows.map(mapBlocklist) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load school data.' }); }
});
app.post('/api/admin/blocklists', requireAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Enter a blocklist name.' });
  const item = { id: crypto.randomUUID(), name, sites: cleanSites(req.body?.sites) };
  try {
    const result = await pool.query(
      'INSERT INTO blocklists (id,name,sites) VALUES ($1,$2,$3::jsonb) RETURNING *',
      [item.id, item.name, JSON.stringify(item.sites)]
    );
    res.status(201).json(mapBlocklist(result.rows[0]));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not create blocklist.' }); }
});
app.put('/api/admin/blocklists/:id', requireAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: 'Enter a blocklist name.' });
  try {
    const result = await pool.query(
      'UPDATE blocklists SET name=$2, sites=$3::jsonb, updated_at=NOW() WHERE id=$1 RETURNING *',
      [req.params.id, name, JSON.stringify(cleanSites(req.body?.sites))]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Blocklist not found.' });
    res.json(mapBlocklist(result.rows[0]));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not update blocklist.' }); }
});
app.delete('/api/admin/blocklists/:id', requireAdmin, async (req, res) => {
  if (req.params.id === 'default') return res.status(400).json({ error: 'The default blocklist cannot be deleted.' });
  try {
    const used = await pool.query('SELECT 1 FROM classes WHERE blocklist_id=$1 LIMIT 1', [req.params.id]);
    if (used.rowCount) return res.status(409).json({ error: 'Move classes to another blocklist before deleting this one.' });
    const result = await pool.query('DELETE FROM blocklists WHERE id=$1', [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Blocklist not found.' });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not delete blocklist.' }); }
});
app.post('/api/admin/classes', requireAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const blocklistId = String(req.body?.blocklistId || 'default');
  if (!name) return res.status(400).json({ error: 'Enter a class name.' });
  try {
    const exists = await pool.query('SELECT 1 FROM blocklists WHERE id=$1', [blocklistId]);
    if (!exists.rowCount) return res.status(400).json({ error: 'Choose a valid blocklist.' });
    let item;
    for (let i=0; i<5; i++) {
      const candidate = { id: crypto.randomUUID(), name, code: makeCode(), blocklistId };
      try {
        const result = await pool.query(
          'INSERT INTO classes (id,name,code,blocklist_id) VALUES ($1,$2,$3,$4) RETURNING *',
          [candidate.id,candidate.name,candidate.code,candidate.blocklistId]
        );
        item = mapClass(result.rows[0]); break;
      } catch (e) { if (e.code !== '23505') throw e; }
    }
    if (!item) throw new Error('Could not generate a unique class code.');
    res.status(201).json(item);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not create class.' }); }
});
app.put('/api/admin/classes/:id', requireAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 60);
  const blocklistId = String(req.body?.blocklistId || '');
  if (!name || !blocklistId) return res.status(400).json({ error: 'Enter a class name and choose a valid blocklist.' });
  try {
    const result = await pool.query(
      'UPDATE classes SET name=$2, blocklist_id=$3 WHERE id=$1 RETURNING *',
      [req.params.id,name,blocklistId]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Class not found, or blocklist is invalid.' });
    res.json(mapClass(result.rows[0]));
  } catch (e) { console.error(e); res.status(400).json({ error: 'Could not update class. Check the selected blocklist.' }); }
});
app.delete('/api/admin/classes/:id', requireAdmin, async (req, res) => {
  try {
    const result = await pool.query('DELETE FROM classes WHERE id=$1', [req.params.id]);
    if (!result.rowCount) return res.status(404).json({ error: 'Class not found.' });
    res.json({ ok: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not delete class.' }); }
});
app.get('/api/student/blocklist', async (req, res) => {
  const code = String(req.query.code || '').trim().toUpperCase();
  try {
    const result = await pool.query(
      'SELECT c.name AS class_name, b.id AS blocklist_id, b.sites, b.updated_at FROM classes c JOIN blocklists b ON b.id=c.blocklist_id WHERE c.code=$1',
      [code]
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Class code not found.' });
    const row = result.rows[0];
    res.set('Cache-Control', 'no-store');
    res.json({ className: row.class_name, blocklistId: row.blocklist_id, version: new Date(row.updated_at).toISOString(), sites: row.sites || [] });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Could not load the class blocklist.' }); }
});

const clients = new Map();
const rooms = new Map();
function send(ws, data) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function roomMap(room) { if (!rooms.has(room)) rooms.set(room, new Map()); return rooms.get(room); }
async function validRoom(room) {
  if (room === ROOM_CODE) return true;
  const result = await pool.query('SELECT 1 FROM classes WHERE code=$1', [room]);
  return result.rowCount > 0;
}
function sendRoster(room) {
  const roster = [...(rooms.get(room)?.values() || [])]
    .map(ws => clients.get(ws)).filter(x => x && x.role === 'student')
    .map(x => ({ id: x.id, name: x.name, sharing: x.sharing === true, locked: x.locked === true }));
  for (const ws of rooms.get(room)?.values() || []) if (clients.get(ws)?.role === 'teacher') send(ws, { type: 'roster', students: roster });
}
wss.on('connection', ws => {
  ws.on('message', async raw => {
    let m; try { m = JSON.parse(raw.toString()); } catch { return; }
    const c = clients.get(ws);
    if (m.type === 'join') {
      const room = String(m.room || '').trim().toUpperCase();
      try {
        if (!(await validRoom(room)) || !['teacher','student'].includes(m.role)) return send(ws, {type:'error', message:'Invalid classroom code or role.'});
        if (m.role === 'teacher' && (!TEACHER_PASSWORD || m.password !== TEACHER_PASSWORD)) return send(ws, {type:'error', message:'Teacher password is incorrect.'});
        const id = crypto.randomUUID();
        const info = { id, role:m.role, name: m.role === 'teacher' ? 'Teacher' : String(m.name || 'Student').slice(0,40), room, sharing:false, locked:false };
        clients.set(ws, info); roomMap(room).set(id, ws);
        send(ws, {type:'joined', id, role:info.role}); sendRoster(room);
      } catch (e) { console.error(e); send(ws, {type:'error', message:'Could not connect to classroom.'}); }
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
      sendRoster(c.room); return;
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
async function start() {
  await initDatabase();
  server.listen(PORT, () => console.log(`Classroom monitor listening on ${PORT}`));
}
start().catch(error => { console.error('Database startup failed:', error); process.exit(1); });
