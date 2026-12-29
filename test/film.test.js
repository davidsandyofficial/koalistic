// Films: the file they are written to, the camera they share with the player, and the pages that make them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compile, createSim } from '../src/index.js';
import { createOperator } from '../src/camera.js';
import { chunksOf, plansFor } from '../src/film.js';
import { serve } from '../src/serve.js';
import { writeMp4 } from '../src/mp4.js';

/** Every box in an MP4 file by its path, such as moov/trak/tkhd. */
function boxes(bytes, from = 0, to = bytes.length, path = '', out = []) {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  for (let at = from; at < to;) {
    const size = view.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    assert.ok(size >= 8 && at + size <= to, `${path}${name} has a size of ${size}`);
    out.push({ path: path + name, at: at + 8, end: at + size });
    if (['moov', 'trak', 'mdia', 'minf', 'dinf', 'stbl'].includes(name)) boxes(bytes, at + 8, at + size, `${path}${name}/`, out);
    at += size;
  }
  return out;
}
const film = () => ({
  video: { codec: 'avc1.640028', width: 1280, height: 720, description: Uint8Array.of(1, 100, 0, 40, 255, 225, 0, 0), samples: Array.from({ length: 45 }, (_, i) => ({ data: new Uint8Array(20 + i).fill(i), duration: 1e6 / 30, key: i % 15 === 0 })) },
  audio: { codec: 'mp4a.40.2', rate: 48000, channels: 2, description: Uint8Array.of(0x11, 0x90), samples: Array.from({ length: 70 }, (_, i) => ({ data: new Uint8Array(9).fill(100 + i), duration: (1024 / 48000) * 1e6, key: true })) },
});

test('an MP4 file holds every picture and sound where its index says', () => {
  const bytes = writeMp4(film());
  const list = boxes(bytes);
  assert.deepEqual(list.filter((b) => !b.path.includes('/')).map((b) => b.path), ['ftyp', 'moov', 'mdat'], 'the index comes first, so that it plays while it loads');
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const traks = list.filter((b) => b.path === 'moov/trak');
  assert.equal(traks.length, 2);
  [[45, (i) => [i, 20 + i]], [70, (i) => [100 + i, 9]]].forEach(([count, want], t) => {
    const inside = list.filter((b) => b.at > traks[t].at && b.end <= traks[t].end);
    const box = (name) => inside.find((b) => b.path.endsWith(`stbl/${name}`)).at;
    const [stsz, stco, stsc, stts] = ['stsz', 'stco', 'stsc', 'stts'].map(box);
    assert.equal(view.getUint32(stsz + 8), count);
    const runs = Array.from({ length: view.getUint32(stsc + 4) }, (_, i) => [view.getUint32(stsc + 8 + i * 12), view.getUint32(stsc + 12 + i * 12)]);
    let n = 0;
    for (let c = 0; c < view.getUint32(stco + 4); c++) {
      let at = view.getUint32(stco + 8 + c * 4);
      const each = runs.filter(([first]) => first <= c + 1).at(-1)[1];
      for (let k = 0; k < each; k++, n++) {
        const [value, size] = want(n);
        assert.equal(view.getUint32(stsz + 12 + n * 4), size);
        assert.ok(bytes.subarray(at, at + size).every((v) => v === value), `sample ${n} of track ${t}`);
        at += size;
      }
    }
    assert.equal(n, count);
    let ticks = 0;
    for (let i = 0; i < view.getUint32(stts + 4); i++) ticks += view.getUint32(stts + 8 + i * 8) * view.getUint32(stts + 12 + i * 8);
    const mdhd = inside.find((b) => b.path.endsWith('mdhd')).at;
    assert.ok(Math.abs(ticks / view.getUint32(mdhd + 12) - 1.5) < 0.01, `track ${t} lasts ${ticks / view.getUint32(mdhd + 12)} s`);
  });
});

test('a film without sound, and one in the other formats browsers write', () => {
  const quiet = film();
  delete quiet.audio;
  assert.equal(boxes(writeMp4(quiet)).filter((b) => b.path === 'moov/trak').length, 1);
  const other = film();
  Object.assign(other.video, { codec: 'vp09.00.40.08', description: null });
  Object.assign(other.audio, { codec: 'opus', description: null });
  const text = Buffer.from(writeMp4(other)).toString('latin1');
  for (const name of ['vp09', 'vpcC', 'Opus', 'dOps']) assert.ok(text.includes(name), name);
});

const GAME = `game "Roll" sketch
rate 60 Hz
input { jump }
body Floor { shape = ground(); material = grass; fixed = true }
body Ball { shape = sphere(0.4 m); material = rubber; position = vec3(0 m, 3 m, 0 m); velocity = vec3(2 m/s, 0 m/s, 0 m/s) }
tick { if jump.pressed { kick(Ball, vec3(0, 5, 0) * Ball.mass * 1 m/s) } }
view { chase(Ball, 5 m, 2 m); sun(35 deg, 210 deg) }`;

test('the camera follows gently, and in a film exactly the same way every time', () => {
  const path = () => {
    const sim = createSim(compile(GAME).program, { seed: 1 });
    const operator = createOperator();
    const seen = [];
    for (let i = 0; i < 120; i++) {
      sim.step({});
      operator.follow(sim.scene(), 1 / 60, sim);
      if (i === 60) operator.jolt({ do: 'blast', at: [2, 0, 0], energy: 1e6 });
      const { eye, target } = operator.view(i / 60);
      seen.push({ eye, target, shaken: Math.hypot(...eye.map((v, k) => v - operator.eye[k])) });
    }
    return seen;
  };
  const [a, b] = [path(), path()];
  assert.deepEqual(a, b);
  assert.equal(a[59].shaken, 0);
  assert.ok(Math.max(...a.slice(60, 70).map((v) => v.shaken)) > 0.01, 'a blast shakes the camera');
  assert.ok(a[119].shaken < 0.01, 'and it calms down');
  const [still, moved] = [a[118].target[0], a[20].target[0]];
  assert.ok(still > moved + 1, 'it follows the ball');
});

test('a film is cut into one step for each picture, with the right number of ticks', () => {
  const steps = chunksOf({ ticks: 100, rate: 60, fps: 24 });
  assert.equal(steps.length, Math.round((100 / 60) * 24));
  assert.equal(steps.reduce((s, n) => s + n, 0), 100);
  assert.ok(steps.every((n) => n === 2 || n === 3));
});

test('sizes for wide, tall and square films are even and fit what phones can write', () => {
  for (const shape of ['wide', 'tall', 'square']) {
    const { width, height } = plansFor(shape, 1080);
    assert.ok(width % 2 === 0 && height % 2 === 0 && width * height <= 1920 * 1088, `${width}x${height}`);
  }
  assert.ok(plansFor('tall').height > plansFor('tall').width);
});

test('only the page that was asked to can hand in a film', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'koala-'));
  writeFileSync(join(folder, 'roll.koala'), GAME);
  let got = null;
  const job = { frames: [], seconds: 1, done: (bytes) => (got = bytes) };
  const server = await serve(join(folder, 'roll.koala'), { port: 0, host: '127.0.0.1', film: job });
  try {
    const page = await (await fetch(server.film)).text();
    assert.match(page, /makeFilm/);
    const wrong = await fetch(`${server.here}film/made/guess`, { method: 'POST', body: 'x' });
    assert.equal(wrong.status, 404);
    assert.equal(got, null);
    const right = await fetch(server.film.replace('/film/', '/film/made/'), { method: 'POST', body: 'movie' });
    assert.equal(right.status, 200);
    assert.equal(Buffer.from(got).toString(), 'movie');
  } finally {
    server.close();
  }
  assert.ok(readFileSync(new URL('../src/player.js', import.meta.url), 'utf8').includes('Make a film'));
});
