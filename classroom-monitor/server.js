const express = require('express');
const http = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const path = require('path');
const crypto = require('crypto');
const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ server });
const PORT = process.env.PORT || 3000;
const ROOM_CODE = process.env.ROOM_CODE;
const TEACHER_PASSWORD = process.env.TEACHER_PASSWORD;
if (!ROOM_CODE || !TEACHER_PASSWORD) {
  console.error('Set ROOM_CODE and TEACHER_PASSWORD environment variables.');
  process.exit(1);
}
app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true }));
const clients = new Map();
const rooms = new Map();
function send(ws, data) { if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data)); }
function roomMap(room) { if (!rooms.has(room)) rooms.set(room, new Map()); return rooms.get(room); }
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
      if (m.room !== ROOM_CODE || !['teacher','student'].includes(m.role)) return send(ws, {type:'error', message:'Invalid classroom code or role.'});
      if (m.role === 'teacher' && m.password !== TEACHER_PASSWORD) return send(ws, {type:'error', message:'Teacher password is incorrect.'});
      const id = crypto.randomUUID();
      const info = { id, role:m.role, name: m.role === 'teacher' ? 'Teacher' : String(m.name || 'Student').slice(0,40), room:m.room, sharing:false, locked:false };
      clients.set(ws, info); roomMap(m.room).set(id, ws);
      send(ws, {type:'joined', id, role:info.role}); sendRoster(m.room);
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
