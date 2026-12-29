// Pictures inside models, for photographs, which have no browser to read them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { look, open } from '../src/agent.js';
import { readModel } from '../src/glb.js';
import { decodePicture } from '../src/pictures.js';

const { files, want } = JSON.parse(readFileSync(new URL('./data/pictures.json', import.meta.url), 'utf8'));
const bytes = (name) => Buffer.from(files[name], 'base64');

for (const name of ['jpeg', 'progressive', 'restarts', 'gray', 'png', 'palette', 'alpha']) {
  test(`reads a ${name} picture`, () => {
    const { width, height, data } = decodePicture(bytes(name));
    assert.deepEqual([width, height], [40, 24]);
    [[0, 0], [39, 23], [20, 12], [7, 19], [33, 4]].forEach(([x, y], i) => {
      const got = Array.from(data.subarray((y * 40 + x) * 4, (y * 40 + x) * 4 + 3));
      const near = Math.max(...got.map((v, k) => Math.abs(v - want[name][i][k])));
      // Colours of JPEGs are stored at half size, and programs differ in how they blend them back.
      assert.ok(near <= (name === 'jpeg' || name === 'restarts' ? 14 : 2), `${name} at ${x},${y}: ${got}, want ${want[name][i]}`);
    });
  });
}

test('says so when it can\'t read a picture', () => {
  assert.equal(decodePicture(bytes('webp')), null);
  assert.equal(decodePicture(Buffer.from('nothing like a picture')), null);
  assert.equal(decodePicture(bytes('jpeg').subarray(0, 300)) === undefined, false);
});

/** A square, 2 m wide, that faces the camera and wears one picture. */
function poster(picture, type, texture = { source: 0 }, more = {}) {
  const place = Buffer.from(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 2, 0, -1, 2, 0]).buffer);
  const uv = Buffer.from(new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]).buffer);
  const faces = Buffer.from(new Uint16Array([0, 1, 2, 0, 2, 3]).buffer);
  const pad = (v, fill) => Buffer.concat([v, Buffer.alloc((4 - (v.length % 4)) % 4, fill)]);
  const parts = [place, uv, faces, picture].map((v) => pad(v, 0));
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0 } }],
    textures: [texture], images: [{ bufferView: 3, mimeType: type }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-1, 0, 0], max: [1, 2, 0] }, { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' }, { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' }],
    bufferViews: parts.map((v, i) => ({ buffer: 0, byteOffset: parts.slice(0, i).reduce((s, p) => s + p.length, 0), byteLength: [place, uv, faces, picture][i].length })),
    buffers: [{ byteLength: parts.reduce((s, p) => s + p.length, 0) }], ...more,
  }));
  const chunk = (kind, v) => {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(v.length, 0);
    head.writeUInt32LE(kind, 4);
    return Buffer.concat([head, v]);
  };
  const body = Buffer.concat([chunk(0x4e4f534a, pad(json, 32)), chunk(0x004e4942, Buffer.concat(parts))]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + body.length, 8);
  return Buffer.concat([head, body]);
}

test('a model whose pictures are WebP, as TRELLIS.2 writes them, keeps its pictures', () => {
  const extensions = { extensionsUsed: ['EXT_texture_webp'], extensionsRequired: ['EXT_texture_webp'] };
  const model = readModel(poster(bytes('webp'), 'image/webp', { extensions: { EXT_texture_webp: { source: 0 } } }, extensions));
  assert.equal(model.parts[0].look.pictures.paint, 0);
  assert.equal(model.images[0].type, 'image/webp');
});

test('photographs show the pictures on a model, and say when they can\'t', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'koala-'));
  const source = `game "Poster" sketch
rate 60 Hz
body Wall { shape = model("poster.glb", 2 m); material = plastic; position = vec3(0 m, 1 m, 0 m); facing = yaw(180 deg); fixed = true }
tick {}
view { camera(vec3(0 m, 1 m, 2.4 m), vec3(0 m, 1 m, 0 m)); sun(50 deg, 180 deg) }`;
  const shoot = async (picture, type) => {
    writeFileSync(join(folder, 'poster.glb'), poster(picture, type));
    const game = open(source, { folder });
    assert.ok(game.ok, JSON.stringify(game.diagnostics));
    return look(game, { width: 40, height: 24, samples: 12 });
  };
  const seen = await shoot(bytes('png'), 'image/png');
  const { data, width, height } = decodePicture(seen.png);
  const at = (u, v) => Array.from(data.subarray((Math.floor(v * height) * width + Math.floor(u * width)) * 4).subarray(0, 3));
  // The picture gets redder to the right and greener towards the bottom.
  const [left, right] = [at(0.3, 0.3), at(0.7, 0.3)];
  assert.ok(right[0] > left[0] + 40, `left ${left}, right ${right}`);
  assert.ok(at(0.4, 0.8)[1] > at(0.4, 0.15)[1] + 40, `${at(0.4, 0.8)} ${at(0.4, 0.15)}`);
  const blind = await shoot(bytes('webp'), 'image/webp');
  assert.match(blind.notes.join(' '), /poster\.glb.*WebP/);
});

test('a model packed with meshoptimizer is the same as the plain one', () => {
  const stored = JSON.parse(readFileSync(new URL('./data/models.json', import.meta.url), 'utf8'));
  const [plain, packed] = ['plain', 'packed'].map((k) => readModel(Buffer.from(stored[k], 'base64')));
  assert.ok(Buffer.from(stored.packed, 'base64').toString('latin1').includes('EXT_meshopt_compression'));
  assert.equal(packed.parts[0].mesh.index.length, plain.parts[0].mesh.index.length);
  // The corners may come in another order, so they are matched by the closest one.
  const [a, b] = [plain, packed].map((m) => m.parts[0].mesh.data);
  let worst = 0;
  for (let i = 0; i < a.length; i += 8) {
    let best = Infinity;
    for (let j = 0; j < b.length; j += 8) best = Math.min(best, Math.hypot(...[0, 1, 2, 6, 7].map((k) => a[i + k] - b[j + k])));
    worst = Math.max(worst, best);
  }
  assert.ok(worst < 0.002, `off by ${worst}`);
});

test('a moving figure is photographed in the middle of its movement', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'koala-'));
  const slide = readModel(poster(bytes('png'), 'image/png'));
  slide.clips = { Rise: {} };
  slide.pose = (name, at) => slide.parts.map((p) => p.mesh.data.map((v, i) => (i % 8 === 1 ? v + at : v)));
  writeFileSync(join(folder, 'poster.glb'), poster(bytes('png'), 'image/png'));
  const game = open(`game "Rise" sketch
rate 60 Hz
body Wall { shape = model("poster.glb", 2 m); material = plastic; position = vec3(0 m, 1 m, 0 m); facing = yaw(180 deg); fixed = true }
tick {}
view { animate(Wall, "Rise", time * 8); camera(vec3(0 m, 1 m, 2.4 m), vec3(0 m, 1 m, 0 m)); sun(50 deg, 180 deg) }`, { folder });
  game.models.set('poster.glb', slide);
  const early = decodePicture((await look(game, { inputs: [{ for: 0.1 }], at: 0.1, width: 32, height: 32, samples: 4 })).png);
  const late = decodePicture((await look(game, { inputs: [{ for: 0.5 }], at: 0.5, width: 32, height: 32, samples: 4 })).png);
  let changed = 0;
  for (let i = 0; i < early.data.length; i += 4) if (Math.abs(early.data[i] - late.data[i]) > 40) changed++;
  assert.ok(changed > 60, `${changed} of ${early.data.length / 4} pixels changed`);
});
