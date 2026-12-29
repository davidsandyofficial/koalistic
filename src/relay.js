// A small relay for online play, with no dependencies: it passes messages between the players
// in a room, hands out seats, and says who left and when. It never runs the game itself.

import { createHash, randomInt } from 'node:crypto';

const MAGIC = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const BIGGEST = 64 * 1024;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const BUSIEST = 400; // messages a second from one player

/** Speaks the WebSocket protocol on a raw connection. */
function talk(socket, { onText, onEnd }) {
  let left = Buffer.alloc(0);
  let whole = [];
  let open = true;
  const frame = (code, body) => {
    const n = body.length;
    const head = n < 126 ? Buffer.from([0x80 | code, n]) : n < 65536 ? Buffer.from([0x80 | code, 126, n >> 8, n & 255]) : null;
    if (open && head) socket.write(Buffer.concat([head, body]));
  };
  const end = () => {
    if (!open) return;
    frame(8, Buffer.alloc(0));
    open = false;
    socket.end();
    onEnd();
  };
  socket.on('data', (chunk) => {
    left = Buffer.concat([left, chunk]);
    while (open && left.length >= 2) {
      const [a, b] = left;
      let n = b & 127;
      let at = 2;
      if (n === 126) {
        if (left.length < 4) return;
        n = left.readUInt16BE(2);
        at = 4;
      }
      // Browsers always mask what they send; anything else is not a browser.
      if (n === 127 || !(b & 128) || n > BIGGEST) return end();
      if (left.length < at + 4 + n) return;
      const mask = left.subarray(at, at + 4);
      const body = Buffer.from(left.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) body[i] ^= mask[i & 3];
      left = left.subarray(at + 4 + n);
      const code = a & 15;
      if (code === 8) return end();
      if (code === 9) frame(10, body);
      else if (code === 1 || code === 0) {
        whole.push(body);
        if (whole.reduce((s, p) => s + p.length, 0) > BIGGEST) return end();
        if (a & 128) {
          const text = Buffer.concat(whole).toString('utf8');
          whole = [];
          onText(text);
        }
      }
    }
    return undefined;
  });
  const beat = setInterval(() => frame(9, Buffer.alloc(0)), 20000);
  const gone = () => {
    clearInterval(beat);
    if (open) {
      open = false;
      onEnd();
    }
  };
  socket.on('close', gone);
  socket.on('error', gone);
  socket.setNoDelay?.(true);
  return { send: (text) => frame(1, Buffer.from(text)), end };
}

/**
 * Adds rooms to an HTTP server, at /room.
 * @param {import('node:http').Server} server
 */
export function addRooms(server) {
  const rooms = new Map();
  const newCode = () => {
    let code;
    do code = Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    while (rooms.has(code));
    return code;
  };

  server.on('upgrade', (request, socket) => {
    const key = request.headers['sec-websocket-key'];
    if (new URL(request.url, 'http://x').pathname !== '/room' || !key) return socket.destroy();
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash('sha1').update(key + MAGIC).digest('base64')}\r\n\r\n`);
    const me = { room: null, seat: -1, upTo: 0, count: 0, since: Date.now() };
    const line = talk(socket, { onText, onEnd });
    me.say = (m) => line.send(JSON.stringify(m));
    const sorry = (why) => {
      me.say({ kind: 'sorry', why });
      line.end();
    };
    const tell = (room) => room.members.forEach((p, i) => p.say({ kind: 'room', code: room.code, count: room.members.length, host: i === 0 }));

    function onText(text) {
      const now = Date.now();
      if (now - me.since > 1000) [me.since, me.count] = [now, 0];
      if (++me.count > BUSIEST) return sorry('Too many messages at once.');
      let m;
      try {
        m = JSON.parse(text);
      } catch {
        return undefined;
      }
      if (m === null || typeof m !== 'object') return undefined;
      if (m.kind === 'join' && !me.room) return join(m);
      const { room } = me;
      if (!room) return undefined;
      if (m.kind === 'start' && !room.started && room.members[0] === me) return start(room);
      if (!room.started || (m.kind !== 'in' && m.kind !== 'note')) return undefined;
      if (m.kind === 'in' && Number.isInteger(m.tick) && Array.isArray(m.list)) me.upTo = Math.max(me.upTo, m.tick + m.list.length);
      const out = JSON.stringify({ ...m, from: me.seat });
      for (const p of room.members) if (p !== me && !p.gone) p.line.send(out);
      return undefined;
    }
    me.line = line;

    function join(m) {
      const players = Number(m.players);
      if (!Number.isInteger(players) || players < 2 || players > 16 || typeof m.fingerprint !== 'string') return sorry('This game can\'t be played online.');
      let room;
      if (m.code) {
        room = rooms.get(String(m.code).toUpperCase());
        if (!room) return sorry('There is no room with that code.');
        if (room.fingerprint !== m.fingerprint) return sorry('That room is for a different game, or another version of this one.');
        if (room.started) return sorry('That game has already started.');
        if (room.members.length >= room.players) return sorry('That room is full.');
      } else {
        if (rooms.size >= 500) return sorry('This server is full.');
        const code = newCode();
        room = { code, players, fingerprint: m.fingerprint.slice(0, 64), members: [], started: false };
        rooms.set(code, room);
      }
      me.room = room;
      room.members.push(me);
      tell(room);
      if (room.members.length === room.players) start(room);
      return undefined;
    }
    function start(room) {
      room.started = true;
      const seed = randomInt(1, 2 ** 31);
      const present = Array.from({ length: room.players }, (_, i) => i < room.members.length);
      room.members.forEach((p, i) => {
        p.seat = i;
        p.say({ kind: 'start', me: i, seed, present });
      });
    }
    function onEnd() {
      const { room } = me;
      if (!room || me.gone) return;
      me.gone = true;
      if (room.started) {
        // Messages pass through here in order, so everyone has the same inputs up to this tick.
        for (const p of room.members) if (!p.gone) p.say({ kind: 'leave', player: me.seat, tick: me.upTo });
      } else {
        room.members = room.members.filter((p) => p !== me);
        tell(room);
      }
      if (room.members.every((p) => p.gone) || !room.members.length) rooms.delete(room.code);
    }
    return undefined;
  });
  return rooms;
}
