// Goin Global live engine merged into Dolo45 Clips (2026-12-24).
// Adapted from dolo-dev-kid/goin-global src/signaling.js: same room /
// viewer / chat / WebRTC relay pattern, minus Goin Global's JWT +
// paywall (Clips has no accounts yet — display name only).
// Rooms are in-memory signaling only; media is peer-to-peer WebRTC.
// TURN: set TURN_URL/TURN_USERNAME/TURN_CREDENTIAL in Render env for
// viewers behind strict NAT — without it, STUN-only may fail for some.
const { Server } = require('socket.io');
const { startRestreamRelay, restreamConfigured } = require('./restream');

const rooms = new Map(); // roomId -> {id,title,category,host,hostSocketId,viewers:Map,chat:[],startedAt}
let ioRef = null;
const clean = (s, n) => (s || '').toString().trim().slice(0, n);
const slug = (s) => clean(s, 40).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'live';

function iceServers() {
  const list = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (process.env.TURN_URL) list.push({ urls: process.env.TURN_URL, username: process.env.TURN_USERNAME || '', credential: process.env.TURN_CREDENTIAL || '' });
  return list;
}
function publicRooms() {
  return [...rooms.values()].map(r => ({ id: r.id, title: r.title, category: r.category, host: r.host, viewers: r.viewers.size, startedAt: r.startedAt }));
}
function broadcastRooms() { if (ioRef) ioRef.emit('live:rooms', publicRooms()); }
function viewers(r) { if (ioRef) ioRef.to('live:' + r.id).emit('live:viewers', { roomId: r.id, count: r.viewers.size }); }

function attachLive(httpServer) {
  const io = new Server(httpServer, { cors: { origin: '*', methods: ['GET', 'POST'] } });
  ioRef = io;
  io.on('connection', (socket) => {
    socket.emit('live:rooms', publicRooms());
    socket.on('live:go', ({ name, title, category }) => {
      const host = clean(name, 32) || 'Dolo45 Streamer';
      let id = slug(host) + '-' + Math.random().toString(36).slice(2, 6);
      const room = { id, title: clean(title, 80) || host + ' live on Dolo45 Clips', category: clean(category, 32) || 'Just Chatting', host, hostSocketId: socket.id, viewers: new Map(), chat: [], startedAt: new Date().toISOString() };
      rooms.set(id, room); socket.join('live:' + id); socket.data.roomId = id; socket.data.role = 'host'; socket.data.name = host;
      socket.emit('live:hosting', { roomId: id, iceServers: iceServers(), restream: restreamConfigured() });
      broadcastRooms();
    });
    socket.on('live:watch', ({ roomId, name }) => {
      const room = rooms.get(roomId);
      if (!room) return socket.emit('live:denied', { reason: 'That stream ended' });
      const viewer = clean(name, 32) || 'Viewer';
      room.viewers.set(socket.id, viewer); socket.join('live:' + roomId);
      socket.data.roomId = roomId; socket.data.role = 'viewer'; socket.data.name = viewer;
      socket.emit('live:joined', { roomId, title: room.title, host: room.host, iceServers: iceServers(), chat: room.chat.slice(-50) });
      io.to(room.hostSocketId).emit('live:viewer-joined', { socketId: socket.id, username: viewer });
      viewers(room); broadcastRooms();
    });
    for (const ev of ['offer', 'answer', 'ice']) {
      socket.on('live:' + ev, ({ to, ...rest }) => { if (to) io.to(to).emit('live:' + ev, { from: socket.id, ...rest }); });
    }
    socket.on('live:chat', ({ text }) => {
      const room = rooms.get(socket.data.roomId); const msg = clean(text, 200);
      if (!room || !msg) return;
      const entry = { user: socket.data.name || 'Viewer', text: msg, at: new Date().toISOString() };
      room.chat.push(entry); if (room.chat.length > 100) room.chat.shift();
      io.to('live:' + room.id).emit('live:chat', entry);
    });
    // Goin Global Restream relay (host only, key stays in Render env).
    socket.on('restream:start', () => {
      if (socket.data.role !== 'host') return socket.emit('restream:error', { reason: 'Host only' });
      if (socket.data.restream) return socket.emit('restream:started');
      const relay = startRestreamRelay((m) => socket.emit('restream:error', { reason: m }));
      if (!relay.ok) return socket.emit('restream:error', { reason: relay.error });
      socket.data.restream = relay; socket.emit('restream:started');
    });
    socket.on('restream:chunk', (chunk) => { if (socket.data.restream && chunk) socket.data.restream.write(Buffer.from(chunk)); });
    socket.on('restream:stop', () => { if (socket.data.restream) { socket.data.restream.stop(); socket.data.restream = null; } });
    socket.on('live:end', () => leave(socket));
    socket.on('disconnect', () => leave(socket));
  });
  return io;
}
function leave(socket) {
  if (socket.data.restream) { socket.data.restream.stop(); socket.data.restream = null; }
  const room = rooms.get(socket.data.roomId); if (!room) return;
  if (socket.data.role === 'host' && room.hostSocketId === socket.id) {
    ioRef.to('live:' + room.id).emit('live:ended', { roomId: room.id }); rooms.delete(room.id);
  } else {
    room.viewers.delete(socket.id);
    ioRef.to(room.hostSocketId).emit('live:viewer-left', { socketId: socket.id }); viewers(room);
  }
  socket.leave('live:' + room.id); delete socket.data.roomId; broadcastRooms();
}
module.exports = { attachLive, publicRooms, iceServers };
