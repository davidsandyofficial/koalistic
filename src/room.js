// Joins a room for online play through a relay, such as the one `koalistic play` runs.

/**
 * @param {string} [address] of the relay; the page's own server is used when left out
 * @returns {(code: string, program: object, on: object) => object}
 */
export const roomsAt = (address) => (code, program, on) => {
  const url = address ?? `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/room`;
  const socket = new WebSocket(url);
  let ended = false;
  const end = (why) => {
    if (ended) return;
    ended = true;
    socket.close();
    on.over(why);
  };
  const say = (m) => socket.readyState === 1 && socket.send(JSON.stringify(m));
  const room = {
    match: null,
    send: say,
    start: () => say({ kind: 'start' }),
    close() {
      ended = true;
      socket.close();
    },
  };
  socket.onopen = () => say({ kind: 'join', code, players: program.players, fingerprint: program.fingerprint });
  socket.onclose = () => end('The other side stopped answering. Check your connection and try again.');
  socket.onmessage = ({ data }) => {
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    if (m.kind === 'room') on.lobby(m);
    else if (m.kind === 'start') on.start(m);
    else if (m.kind === 'sorry') end(m.why);
    else if (m.kind === 'leave') room.match?.leave(m.player, m.tick);
    else {
      room.match?.receive(m);
      if (room.match?.stats.apart) end('This game no longer matches the others, so it stopped. Start again together.');
    }
  };
  return room;
};
