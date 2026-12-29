// Serves one game while you work on it: open it on a computer or a phone on the same network,
// and it reloads whenever the file is saved. Also runs the rooms for online play.

import { existsSync, readFileSync, statSync, watch } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { basename, dirname, join, normalize, sep, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { typeOf } from './build.js';
import { addRooms } from './relay.js';

const SRC = dirname(fileURLToPath(import.meta.url));

const page = (name) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><link rel="icon" href="data:,"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${name.replace(/[<&]/g, '')}</title>
<style>html, body { height: 100%; margin: 0; background: #0d1512; overflow: hidden; } #home { height: 100%; } #bad { position: fixed; inset: auto 0 0 0; max-height: 70%; overflow: auto; margin: 0; padding: 16px; background: #2b0f18; color: #ffd9e2; font: 13px/1.5 ui-monospace, Menlo, Consolas, monospace; white-space: pre-wrap; z-index: 9; }</style></head>
<body><div id="home"></div><pre id="bad" hidden></pre>
<script type="module">
import { compile, formatDiagnostic } from '/src/index.js';
import { loadFiles, playGame } from '/src/player.js';
import { roomsAt } from '/src/room.js';
const bad = document.getElementById('bad');
let game = null;
const get = async (name) => {
  const r = await fetch('/files/' + encodeURIComponent(name));
  if (!r.ok) throw new Error('the game uses ' + name + ', but there is no such file next to it');
  return r.arrayBuffer();
};
async function load() {
  const source = await (await fetch('/game')).text();
  const { ok, diagnostics, program } = compile(source);
  bad.textContent = diagnostics.map((d) => formatDiagnostic(d, source, ${JSON.stringify(name)})).join('\\n\\n');
  bad.hidden = ok;
  if (!ok) return;
  try {
    const models = await loadFiles(program, get);
    game?.stop();
    game = playGame(document.getElementById('home'), program, { models, loadFile: get, connect: roomsAt() });
    globalThis.game = game;
  } catch (e) { bad.textContent = e.message; bad.hidden = false; }
}
await load();
new EventSource('/changes').onmessage = load;
</script></body></html>`;

/**
 * @param {string} file the .koala file
 * @param {{ port?: number, host?: string }} [options]
 */
export function serve(file, { port = 8000, host = '0.0.0.0' } = {}) {
  const folder = resolve(dirname(file)); // so that a bare file name works too
  const waiting = new Set();
  const inside = (base, name) => {
    const path = normalize(join(base, name));
    return path.startsWith(normalize(base + sep)) && existsSync(path) && statSync(path).isFile() ? path : null;
  };
  const server = createServer((request, response) => {
    const send = (type, body, status = 200) => {
      response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      response.end(body);
    };
    let path;
    try {
      path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
    } catch {
      return send('text/plain', 'Bad address', 400);
    }
    if (request.method !== 'GET') return send('text/plain', 'Only GET works here', 405);
    if (path === '/') return send('text/html; charset=utf-8', page(basename(file)));
    if (path === '/game') return send('text/plain; charset=utf-8', readFileSync(file));
    if (path === '/changes') {
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      response.write(':ready\n\n');
      waiting.add(response);
      request.on('close', () => waiting.delete(response));
      return undefined;
    }
    if (path.startsWith('/src/')) {
      const found = inside(SRC, path.slice(5));
      if (found) return send('text/javascript; charset=utf-8', readFileSync(found));
    }
    if (path.startsWith('/files/') && /\.(glb|land|mp3|wav|ogg|m4a)$/i.test(path)) {
      const found = inside(folder, path.slice(7));
      if (found) return send(typeOf(found), readFileSync(found));
    }
    return send('text/plain', 'Not found', 404);
  });
  const rooms = addRooms(server);
  let soon = null;
  const watcher = watch(folder, (_, name) => {
    if (name && name !== basename(file) && !/\.(glb|land|mp3|wav|ogg|m4a)$/i.test(name)) return;
    clearTimeout(soon);
    soon = setTimeout(() => waiting.forEach((r) => r.write('data: changed\n\n')), 120);
  });
  return new Promise((done, fail) => {
    server.on('error', fail);
    server.listen(port, host, () => {
      const { port: used } = server.address();
      const near = Object.values(networkInterfaces()).flat().filter((n) => n.family === 'IPv4' && !n.internal).map((n) => `http://${n.address}:${used}/`);
      done({
        port: used,
        rooms,
        here: `http://localhost:${used}/`,
        near: host === '0.0.0.0' ? near : [],
        close() {
          watcher.close();
          waiting.forEach((r) => r.end());
          server.closeAllConnections?.();
          server.close();
        },
      });
    });
  });
}
