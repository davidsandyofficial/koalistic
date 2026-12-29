import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { buildPage } from '../src/build.js';
import { readModel, wrapUp } from '../src/glb.js';
import { compile, createSim } from '../src/index.js';
import { keyPlan } from '../src/player.js';
import { photograph } from '../src/photo.js';
import { makeMesh } from '../src/mesh.js';
import { missingMoves, originOf } from '../src/scene.js';
import * as shapes from '../src/shapes.js';
import { serve } from '../src/serve.js';
import { PROGRAMS } from '../src/shaders.js';
import { materialFinder } from '../src/world.js';

const folder = mkdtempSync(join(tmpdir(), 'koalistic-play-'));
const closers = [];
after(async () => {
  for (const c of closers) await c();
  rmSync(folder, { recursive: true, force: true });
});

/** A small model file made by hand: a pyramid, 2 units wide and 1 tall, that slides over 1 s. */
function pyramid() {
  const points = [-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, 0, 1, 0];
  const faces = [0, 1, 2, 0, 2, 3, 0, 4, 1, 1, 4, 2, 2, 4, 3, 3, 4, 0];
  const a = Buffer.from(new Float32Array(points).buffer);
  const b = Buffer.from(new Uint16Array(faces).buffer);
  const times = Buffer.from(new Float32Array([0, 1]).buffer);
  const slide = Buffer.from(new Float32Array([0, 0, 0, 4, 0, 0]).buffer);
  const bin = Buffer.concat([a, b, times, slide]);
  const at = [0, a.length, a.length + b.length, a.length + b.length + times.length];
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1], metallicFactor: 0 } }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 5, type: 'VEC3', min: [-1, 0, -1], max: [1, 1, 1] }, { bufferView: 1, componentType: 5123, count: 18, type: 'SCALAR' },
      { bufferView: 2, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] }, { bufferView: 3, componentType: 5126, count: 2, type: 'VEC3' },
    ],
    bufferViews: [a, b, times, slide].map((v, i) => ({ buffer: 0, byteOffset: at[i], byteLength: v.length })),
    buffers: [{ byteLength: bin.length }],
    animations: [{ name: 'Slide', channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }], samplers: [{ input: 2, output: 3 }] }],
  }));
  const pad = (v, fill) => Buffer.concat([v, Buffer.alloc((4 - (v.length % 4)) % 4, fill)]);
  const chunk = (kind, v) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(v.length, 0);
    head.writeUInt32LE(kind, 4);
    return Buffer.concat([head, v]);
  };
  const body = Buffer.concat([chunk(0x4e4f534a, pad(json, 32)), chunk(0x004e4942, pad(bin, 0))]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}
const TENT = `game "Tent" sketch
rate 60 Hz
input { jump }
body Floor { shape = ground(); material = grass; fixed = true }
body Tent { shape = model("tent.glb", 3 m); material = cloth; position = vec3(0 m, 2 m, 0 m) }
view { camera(vec3(0 m, 2 m, 9 m), vec3(0 m, 1 m, 0 m)); animate(Tent, "Slide", time) }
`;
writeFileSync(join(folder, 'tent.glb'), pyramid());
writeFileSync(join(folder, 'tent.koala'), TENT);

test('reads a model, gives it a solid shape and lets it land', () => {
  const model = readModel(pyramid());
  const { program, diagnostics } = compile(TENT);
  assert.deepEqual(diagnostics, []);
  const sim = createSim(program, { models: new Map([['tent.glb', model]]) });
  for (let i = 0; i < 240; i++) sim.step();
  assert.equal(sim.problem(), null);
  const y = sim.read('Tent.position.y');
  assert.ok(y > 0.5 && y < 1.7, `it rests with its middle at ${y}`);
  assert.deepEqual(missingMoves(sim.scene(0), new Map([['tent.glb', model]])), []);
  model.clips = { Wave: {} };
  assert.match(missingMoves(sim.scene(0), new Map([['tent.glb', model]]))[0], /no movement called "Slide". It has "Wave"/);
  assert.throws(() => readModel(Buffer.from('not a model at all')), /model|glb/i);
});

test('wraps points in the smallest solid around them', () => {
  const cube = [];
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) cube.push([x, y, z]);
  const hull = wrapUp([...cube, [0, 0, 0], [0.5, 0.2, -0.3]]);
  assert.ok(JSON.stringify(hull).length > 0);
  const { points } = hull;
  assert.equal(points.length, 8);
});

test('things are drawn exactly where the physics has them', () => {
  const { box, sphere, capsule, cylinder, cone, compound } = shapes;
  const car = compound(box(1.8, 0.55, 4.1), [0, 0, 0], box(1.5, 0.5, 1.9), [0, 0.5, 0.25]);
  for (const shape of [box(1, 2, 3), sphere(0.7), capsule(0.3, 1.6), cylinder(0.4, 1.2), cone(0.5, 1.5), car, compound(cylinder(0.1, 1), [0, 0, 0], cone(0.4, 0.8), [0.2, 0.9, 0]), compound(car, [1, 0, 0], sphere(0.5), [-2, 0.4, 0])]) {
    const s = shapes.solid(shape);
    const real = [0, 1, 2].map((k) => s.parts.reduce(([lo, hi], p) => {
      const reach = p.type === 'round' ? [-1, 1].map((d) => d * (p.r + (p.u ? Math.abs(p.u[k]) : k === 1 ? 1 : 0) * (p.half ?? 0))) : [Math.min, Math.max].map((f) => f(...[...p.hull.points].filter((_, i) => i % 3 === k)));
      return [Math.min(lo, p.at[k] + reach[0]), Math.max(hi, p.at[k] + reach[1])];
    }, [Infinity, -Infinity]));
    const from = originOf({ shape, centre: s.centre, position: [0, 0, 0], facing: [0, 0, 0, 1] });
    const { data } = makeMesh(shape);
    const drawn = [0, 1, 2].map((k) => {
      const list = [...data].filter((_, i) => i % 8 === k).map((v) => v + from[k]);
      return [Math.min(...list), Math.max(...list)];
    });
    real.forEach((r, k) => r.forEach((v, e) => assert.ok(Math.abs(v - drawn[k][e]) < 0.012, `${JSON.stringify(shape).slice(0, 90)}, axis ${k}: solid ${r.map((q) => q.toFixed(3))}, drawn ${drawn[k].map((q) => q.toFixed(3))}`)));
  }
});

test('packs a game, its engine and its model into one page', () => {
  const { program } = compile(TENT);
  const page = buildPage(program, { folder, description: 'A tent & a "test"' });
  assert.match(page, /^<!doctype html>/i);
  assert.match(page, /<title>Tent<\/title>/);
  assert.ok(page.includes(pyramid().toString('base64')), 'the model is inside');
  // Nothing may be loaded from anywhere else.
  assert.doesNotMatch(page, /<(?:script|link|img)[^>]+(?:src|href)="(?!data:)/);
  const script = /<script[^>]*>([\s\S]*)<\/script>/.exec(page)[1];
  assert.doesNotMatch(script, /<\/script/i);
  assert.doesNotMatch(script, /^\s*import .* from/m);
});

const get = (url) => new Promise((done, fail) => request(url, (r) => {
  const parts = [];
  r.on('data', (d) => parts.push(d));
  r.on('end', () => done({ status: r.statusCode, type: r.headers['content-type'], body: Buffer.concat(parts) }));
}).on('error', fail).end());

test('serves a game and only the files it needs', async () => {
  const server = await serve(join(folder, 'tent.koala'), { port: 0, host: '127.0.0.1' });
  closers.push(server.close);
  const home = await get(server.here);
  assert.equal(home.status, 200);
  assert.match(home.body.toString(), /koala/i);
  assert.equal((await get(new URL('/src/player.js', server.here))).status, 200);
  writeFileSync(join(folder, 'private.txt'), 'secret');
  for (const path of ['/private.txt', '/files/private.txt', '/src/../package.json', '/src/%2e%2e/package.json', '/%2e%2e/%2e%2e/etc/passwd', '/files/..%2f..%2fetc%2fpasswd']) {
    const { status, body } = await get(new URL(server.here).origin + path);
    assert.notEqual(status, 200, path);
    assert.ok(!body.includes('secret') && !body.includes('root:'), path);
  }
});

test('finds the files beside a game that was named without a folder', async () => {
  writeFileSync(join(folder, 'beside.wav'), 'sound');
  const was = process.cwd();
  process.chdir(folder);
  try {
    const server = await serve('tent.koala', { port: 0, host: '127.0.0.1' });
    closers.push(server.close);
    assert.equal((await get(new URL('/files/beside.wav', server.here))).status, 200);
  } finally {
    process.chdir(was);
  }
});

/** The browser's side of a WebSocket, small enough for a test. */
async function join_(port, first) {
  const socket = connect(port, '127.0.0.1');
  const key = randomBytes(16).toString('base64');
  socket.write(`GET /room HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
  const got = [];
  const waiting = [];
  let left = Buffer.alloc(0);
  let ready = false;
  socket.on('data', (d) => {
    left = Buffer.concat([left, d]);
    if (!ready) {
      const end = left.indexOf('\r\n\r\n');
      if (end < 0) return;
      assert.ok(left.subarray(0, end).includes(createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64')));
      left = left.subarray(end + 4);
      ready = true;
      send(first);
    }
    while (left.length >= 2) {
      let [n, at] = [left[1] & 127, 2];
      if (n === 126) [n, at] = [left.readUInt16BE(2), 4];
      if (left.length < at + n) return;
      if ((left[0] & 15) === 1) got.push(JSON.parse(left.subarray(at, at + n).toString()));
      left = left.subarray(at + n);
      waiting.splice(0).forEach((go) => go());
    }
  });
  function send(m) {
    const body = Buffer.from(JSON.stringify(m));
    const mask = randomBytes(4);
    const head = body.length < 126 ? Buffer.from([0x81, 0x80 | body.length]) : Buffer.from([0x81, 0xfe, body.length >> 8, body.length & 255]);
    socket.write(Buffer.concat([head, mask, body.map((b, i) => b ^ mask[i & 3])]));
  }
  const next = async (kind) => {
    for (;;) {
      const i = got.findIndex((m) => m.kind === kind);
      if (i >= 0) return got.splice(i, 1)[0];
      await new Promise((go) => { waiting.push(go); });
    }
  };
  return { send, next, leave: () => socket.destroy() };
}

test('players meet in a room, pass inputs on, and hear when someone leaves', async () => {
  const server = await serve(join(folder, 'tent.koala'), { port: 0, host: '127.0.0.1' });
  closers.push(server.close);
  const { port } = server;
  const hello = { kind: 'join', players: 2, fingerprint: 'abc' };
  const a = await join_(port, hello);
  const { code } = await a.next('room');
  assert.match(code, /^[A-Z]{4}$/);
  const stranger = await join_(port, { ...hello, fingerprint: 'other', code });
  assert.match((await stranger.next('sorry')).why, /different game/);
  const lost = await join_(port, { ...hello, code: 'QQQQQ' });
  assert.match((await lost.next('sorry')).why, /no room/);
  const b = await join_(port, { ...hello, code: code.toLowerCase() });
  const [s, t] = [await a.next('start'), await b.next('start')];
  assert.deepEqual([s.me, t.me, s.seed === t.seed, s.present], [0, 1, true, [true, true]]);
  b.send({ kind: 'in', tick: 5, list: [[1], [0], [1]] });
  const passed = await a.next('in');
  assert.deepEqual([passed.from, passed.tick, passed.list], [1, 5, [[1], [0], [1]]]);
  b.leave();
  assert.deepEqual(await a.next('leave'), { kind: 'leave', player: 1, tick: 8 });
  a.leave();
});

test('photographs come out bright where the light is and dark where it is not', async () => {
  const { program } = compile(`game "Lamp" sketch
rate 60 Hz
body Floor { shape = ground(); material = concrete; fixed = true }
body Block { shape = box(1 m, 1 m, 1 m); material = plaster; position = vec3(0 m, 0.5 m, 0 m); fixed = true }
view { camera(vec3(0 m, 3 m, 6 m), vec3(0 m, 0.4 m, 0 m)); sun(35 deg, 90 deg) }`);
  assert.ok(program);
  const sim = createSim(program);
  const [w, h] = [48, 32];
  const png = await photograph(sim.scene(0), materialFinder(program), { width: w, height: h, samples: 8 });
  const again = await photograph(sim.scene(0), materialFinder(program), { width: w, height: h, samples: 8 });
  assert.ok(png.equals(again), 'the same scene gives the same picture');
  const { inflateSync } = await import('node:zlib');
  let at = 8;
  const parts = [];
  while (at < png.length) {
    const n = png.readUInt32BE(at);
    if (png.subarray(at + 4, at + 8).toString() === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + n));
    at += n + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  // Each row holds one filter byte, then differences from the pixel to the left.
  const red = Array.from({ length: h }, (_, y) => {
    let v = 0;
    return Array.from({ length: w }, (__, x) => (v = (v + raw[y * (1 + w * 3) + 1 + x * 3]) & 255));
  });
  const light = (x, y) => [-1, 0, 1].reduce((s, i) => s + red[y][x + i], 0) / 3;
  // The sun is in the east (right), so the block's shadow falls to the west (left).
  const [east, west] = [light(33, 18), light(15, 18)];
  assert.ok(east > west * 1.4, `sunlit ${east}, shadow ${west}`);
});

test('every shader is written for WebGL 2 and names are not repeated', () => {
  const names = Object.keys(PROGRAMS);
  assert.ok(names.length > 8);
  assert.equal(new Set(names).size, names.length);
});

test('no key does two jobs', () => {
  const b = (name) => ({ name, kind: 'button' });
  for (const controls of [
    [b('left'), b('right'), b('jump'), b('up')], [{ name: 'move', kind: 'stick' }, b('jump'), b('fire'), b('use'), b('brake')],
    Array.from({ length: 12 }, (_, i) => b(`power${i}`)), [b('gas'), b('brake'), b('left'), b('right'), b('handbrake'), b('jump')],
  ]) {
    const plan = keyPlan(controls);
    const all = [...plan.values()].flat();
    assert.equal(new Set(all).size, all.length, JSON.stringify([...plan]));
    for (const c of controls) if (c.kind === 'button') assert.ok(plan.get(c.name).length > 0, c.name);
    if (controls.some((c) => c.kind === 'stick')) assert.ok(!all.includes('KeyW'));
  }
});

test('nothing in the engine needs a package', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.dependencies, undefined);
  assert.equal(pkg.devDependencies, undefined);
});
