// Spreads trees, bushes, tussock and stones over endless land. The graphics card decides where
// each one stands, a tile at a time; the answers are read back so that only what the camera can
// see is drawn, each at the detail its distance needs.

import { fillCode, heightCode } from './glsl.js';
import { hash2 } from './land.js';
import { PLANTS, PLANT_STRIDE, leafPicture } from './plants.js';

const SIDE = 32; // places along a tile
const SHEET = 8; // tiles along the picture that they are worked out in
const VIEWS = 8; // directions each far-away tree is painted from
const EACH = 8; // numbers for each thing standing somewhere

/** Works out where things stand. All the spreads of a game share one program, because each takes long to get ready. */
export const createScatterText = (shape, names) => `#version 300 es
precision highp float;
precision highp int;
uniform ivec2 uFrom, uAt;
uniform float uGap, uSeed, uWet; // uWet: how high the water stands
uniform vec4 uRule; // least upright ground, metres kept from the road, snow line, is it green?
uniform vec2 uSizes;
uniform int uWhich; // which of the game's functions says how full a place is
out vec4 color;
${heightCode({ names: shape.names, depth: shape.depth, width: shape.width }, shape.source)}
${fillCode(names, shape.source)}
void main() {
  ivec2 c = ivec2(gl_FragCoord.xy) - uAt + uFrom;
  uint h = hash2_(c + ivec2(int(uSeed)));
  uint g = hash2_(c.yx + ivec2(9173, 421 + int(uSeed)));
  vec2 p = (vec2(c) + 0.5 + (vec2(float(h & 0xffffu), float(h >> 16u)) / 65535.0 - 0.5) * 0.86) * uGap;
  float pick = float(g & 0xffffu) / 65535.0, other = float(g >> 16u) / 65535.0;
  color = vec4(0.0);
  if (pick >= fill_(p, uWhich)) return;
  float near_ = abs(road_(p).x) - ${(shape.width / 2).toFixed(3)};
  if (near_ < uRule.y) return;
  float y = 0.0; vec2 slope = vec2(0.0); bool dry = true;
  for (int k = 0; k < 3 * uOne; k++) {
    float q = land_(p + vec2(k == 1 ? 0.5 : 0.0, k == 2 ? 0.5 : 0.0), 0.25);
    if (k == 0) { y = q; dry = uRule.w < 0.5 || y >= uWet + 0.25; if (!dry) break; }
    else if (k == 1) slope.x = (q - y) / 0.5; else slope.y = (q - y) / 0.5;
  }
  if (!dry) return;
  if (1.0 / sqrt(1.0 + dot(slope, slope)) < uRule.x + (other - 0.5) * 0.08) return;
  float size = mix(uSizes.x, uSizes.y, other * other);
  if (uRule.w > 0.5) { float cold = (y - uRule.z + 330.0) / 260.0 + (pick - 0.5) * 0.8; if (cold > 1.0) return; size *= 1.0 - 0.55 * clamp(cold, 0.0, 1.0); }
  color = vec4(size, slope, y);
}`;

/**
 * @param {WebGL2RenderingContext} gl
 * @param {object} kit the renderer's own helpers
 * @param {object} shape the landscape everything stands on
 */
export function createScatter(gl, kit, shape, { tier, linear }) {
  const G = gl;
  const id = `scatter${(serial += 1)}`;
  const share = [0.6, 1, 1.25][tier]; // of the distances things are drawn to
  const kinds = new Map(); // meshes for each kind of thing
  const spreads = new Map(); // one for each scatter() in the game
  let leaves = null;
  let wheres = []; // the game's functions that say how full a place is, in the order they turned up
  const placing = () => `${id}/${wheres.length}`;
  kit.define(placing(), [FULL, createScatterText(shape, wheres)]);

  // --- meshes -------------------------------------------------------------------------------------

  const COLUMNS = [[3, 0], [3, 12], [4, 24]];
  function upload({ data, index }) {
    const vertices = gl.createBuffer();
    gl.bindVertexArray(null);
    gl.bindBuffer(G.ARRAY_BUFFER, vertices);
    gl.bufferData(G.ARRAY_BUFFER, data, G.STATIC_DRAW);
    const ib = gl.createBuffer();
    gl.bindBuffer(G.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(G.ELEMENT_ARRAY_BUFFER, index, G.STATIC_DRAW);
    return { vertices, ib, count: index.length };
  }
  /** Joins a mesh, or nothing for the flat far-away kind, to a list of places. */
  function join(mesh, places) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    if (mesh) {
      gl.bindBuffer(G.ARRAY_BUFFER, mesh.vertices);
      COLUMNS.forEach(([n, at], i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, n, G.FLOAT, false, PLANT_STRIDE * 4, at);
      });
      gl.bindBuffer(G.ELEMENT_ARRAY_BUFFER, mesh.ib);
    }
    gl.bindBuffer(G.ARRAY_BUFFER, places);
    for (const i of [3, 4]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, 4, G.FLOAT, false, EACH * 4, (i - 3) * 16);
      gl.vertexAttribDivisor(i, 1);
    }
    gl.bindVertexArray(null);
    return vao;
  }
  const lively = () => ({ buffer: gl.createBuffer(), data: new Float32Array(EACH * 64), n: 0, vaos: new Map() });

  function leafTexture() {
    if (leaves) return leaves;
    const { data, w, h } = leafPicture(tier ? 512 : 256);
    leaves = kit.texture(w, h, G.RGBA8, { levels: Math.log2(h) + 1 });
    gl.texSubImage2D(G.TEXTURE_2D, 0, 0, 0, w, h, G.RGBA, G.UNSIGNED_BYTE, data);
    gl.generateMipmap(G.TEXTURE_2D);
    return leaves;
  }

  /** The game's function that says how full a place is, which the program that places things must know. */
  function whereOf(s) {
    const where = s.where?.name.replace(/^f\$/, '') ?? null;
    if (where && !wheres.includes(where)) {
      wheres = [...wheres, where];
      kit.define(placing(), [FULL, createScatterText(shape, wheres)]);
    }
    return where;
  }

  /** A kind of plant. Each colour of it has its own far-away pictures, but shares its meshes. */
  function kindFor(name, color = null) {
    let k = kinds.get(name);
    if (!k) {
      const plan = PLANTS[name];
      const made = plan.variants.map((make) => make());
      k = { plan, name, meshes: made.map((list) => list.map(upload)), size: made.map((list) => [list[0].wide, list[0].tall]), dyed: new Map() };
      kinds.set(name, k);
    }
    if (!k.plan.far) return k;
    // A colour that keeps changing must not fill the memory with pictures.
    const dye = color && (k.dyed.has(color) || k.dyed.size < 8) ? color : k.plan.color;
    if (!k.dyed.has(dye)) k.dyed.set(dye, paint(k, dye));
    return { ...k, pictures: k.dyed.get(dye) };
  }

  /** Paints a tree from all round, to stand in for it far away. */
  function paint(k, color) {
    const [w, h] = tier ? [128, 192] : [64, 96];
    const [W, H] = [w * VIEWS, h * k.meshes.length];
    const pictures = [0, 1].map(() => kit.texture(W, H, G.RGBA8, { levels: 5 }));
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(G.FRAMEBUFFER, f);
    pictures.forEach((t, i) => gl.framebufferTexture2D(G.FRAMEBUFFER, G.COLOR_ATTACHMENT0 + i, G.TEXTURE_2D, t, 0));
    const depth = gl.createRenderbuffer();
    gl.bindRenderbuffer(G.RENDERBUFFER, depth);
    gl.renderbufferStorage(G.RENDERBUFFER, G.DEPTH_COMPONENT24, W, H);
    gl.framebufferRenderbuffer(G.FRAMEBUFFER, G.DEPTH_ATTACHMENT, G.RENDERBUFFER, depth);
    gl.drawBuffers([G.COLOR_ATTACHMENT0, G.COLOR_ATTACHMENT1]);
    gl.disable(G.CULL_FACE);
    gl.disable(G.BLEND);
    gl.enable(G.DEPTH_TEST);
    gl.depthMask(true);
    gl.depthFunc(G.LEQUAL);
    gl.viewport(0, 0, W, H);
    // Edges fade into the colour of the leaves, not into black.
    const mean = linear(color).map((v) => Math.sqrt(v * 0.75));
    gl.clearBufferfv(G.COLOR, 0, [...mean, 0]);
    gl.clearBufferfv(G.COLOR, 1, [0.5, 0.75, 0.75, 0.7]);
    gl.clearBufferfv(G.DEPTH, 0, [1]);
    kit.use('plantPaint');
    kit.bind('uLeaves', leafTexture());
    kit.set('uPlant', linear(color));
    kit.set('uPlantBark', linear(k.plan.bark));
    k.meshes.forEach(([mesh], row) => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(G.ARRAY_BUFFER, mesh.vertices);
      COLUMNS.forEach(([n, at], i) => {
        gl.enableVertexAttribArray(i);
        gl.vertexAttribPointer(i, n, G.FLOAT, false, PLANT_STRIDE * 4, at);
      });
      gl.bindBuffer(G.ELEMENT_ARRAY_BUFFER, mesh.ib);
      kit.set('uSpan', [...k.size[row], 0, 0]);
      for (let v = 0; v < VIEWS; v++) {
        gl.viewport(v * w, row * h, w, h);
        kit.set('uTurn', (v / VIEWS) * 2 * Math.PI);
        gl.drawElements(G.TRIANGLES, mesh.count, G.UNSIGNED_SHORT, 0);
      }
      gl.bindVertexArray(null);
      gl.deleteVertexArray(vao);
    });
    gl.deleteFramebuffer(f);
    gl.deleteRenderbuffer(depth);
    for (const t of pictures) {
      kit.holding(t);
      gl.generateMipmap(G.TEXTURE_2D);
    }
    return pictures;
  }

  // --- where things stand ------------------------------------------------------------------------------

  const sheet = kit.texture(SIDE * SHEET, SIDE * SHEET, G.RGBA16F, { filter: G.NEAREST });
  const sheetTo = kit.target([sheet]);
  let wet = -1e6;
  let asked = null; // tiles whose answers are on their way back

  function spreadFor(s, i, snowline) {
    const key = `${i}/${s.kind}/${s.spacing}/${s.where?.name ?? ''}/${s.color ?? ''}`;
    let q = spreads.get(key);
    if (!q) {
      const kind = kindFor(s.kind, s.color);
      const gap = Math.max(s.kind === 'tussock' ? 0.5 : 0.8, s.spacing);
      const where = whereOf(s);
      const lods = kind.meshes[0].length + (kind.plan.far ? 1 : 0);
      q = { kind, gap, where, seed: 17 + i * 101, tiles: new Map(), reach: kind.plan.reach * share * (kind.plan.far ? 1 : Math.min(1.6, Math.max(1, gap / 1.2))), lists: kind.meshes.map(() => Array.from({ length: lods }, lively)), snowline };
      spreads.set(key, q);
    }
    q.color = s.color;
    q.used = true;
    return q;
  }

  /** Finds tiles that are near enough to need, and asks for the closest few that are missing. */
  function ask(eye, base, vistaKit) {
    if (asked || !kit.ready(placing())) return;
    const missing = [];
    for (const q of spreads.values()) {
      const across = q.gap * SIDE;
      const [x, z] = [eye[0] + base[0], eye[2] + base[1]];
      const [ci, cj] = [Math.floor(x / across), Math.floor(z / across)];
      const n = Math.ceil(q.reach / across);
      if (q.at !== `${ci},${cj}` || q.short) {
        q.at = `${ci},${cj}`;
        q.short = false;
        for (const [key, t] of q.tiles) {
          if (Math.hypot((t.i + 0.5) * across - x, (t.j + 0.5) * across - z) > q.reach + across * 2.5) {
            if (t.buffer) [gl.deleteBuffer(t.buffer), t.vaos.forEach((v) => gl.deleteVertexArray(v))];
            q.tiles.delete(key);
          }
        }
        for (let j = cj - n; j <= cj + n; j++) {
          for (let i = ci - n; i <= ci + n; i++) {
            const d = Math.hypot(Math.max(0, i * across - x, x - (i + 1) * across), Math.max(0, j * across - z, z - (j + 1) * across));
            if (d < q.reach && !q.tiles.has(`${i},${j}`)) missing.push({ q, i, j, d: d / q.reach });
          }
        }
      }
    }
    if (!missing.length) return;
    missing.sort((a, b) => a.d - b.d);
    const batch = missing.slice(0, SHEET * SHEET);
    for (const m of missing.slice(SHEET * SHEET)) m.q.short = true;
    gl.disable(G.DEPTH_TEST);
    gl.disable(G.CULL_FACE);
    gl.disable(G.BLEND);
    gl.bindFramebuffer(G.FRAMEBUFFER, sheetTo);
    gl.viewport(0, 0, SIDE * SHEET, SIDE * SHEET);
    gl.enable(G.SCISSOR_TEST);
    batch.forEach(({ q, i, j }, n) => {
      const at = [(n % SHEET) * SIDE, Math.floor(n / SHEET) * SIDE];
      const { plan } = q.kind;
      kit.use(placing());
      vistaKit();
      kit.set('uOne', 1);
      kit.set('uWhich', q.where ? wheres.indexOf(q.where) : -1);
      kit.set('uAt', at);
      kit.set('uFrom', [i * SIDE, j * SIDE]);
      kit.set('uGap', q.gap);
      kit.set('uSeed', q.seed);
      kit.set('uRule', [plan.steep, plan.clear, q.snowline, plan.green ? 1 : 0]);
      kit.set('uSizes', plan.size);
      kit.set('uWet', wet);
      gl.scissor(at[0], at[1], SIDE, SIDE);
      kit.triangle();
      q.tiles.set(`${i},${j}`, { i, j, n: 0 });
    });
    gl.disable(G.SCISSOR_TEST);
    const rows = Math.ceil(batch.length / SHEET) * SIDE;
    const buffer = gl.createBuffer();
    gl.bindBuffer(G.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(G.PIXEL_PACK_BUFFER, SIDE * SHEET * rows * 16, G.STREAM_READ);
    gl.readPixels(0, 0, SIDE * SHEET, rows, G.RGBA, G.FLOAT, 0);
    gl.bindBuffer(G.PIXEL_PACK_BUFFER, null);
    asked = { batch, buffer, rows, done: gl.fenceSync(G.SYNC_GPU_COMMANDS_COMPLETE, 0) };
    gl.flush();
  }

  function collect() {
    if (!asked) return;
    const state = gl.clientWaitSync(asked.done, 0, 0);
    if (state === G.TIMEOUT_EXPIRED) return;
    const { batch, buffer, rows, done } = asked;
    asked = null;
    gl.deleteSync(done);
    const px = new Float32Array(SIDE * SHEET * rows * 4);
    gl.bindBuffer(G.PIXEL_PACK_BUFFER, buffer);
    gl.getBufferSubData(G.PIXEL_PACK_BUFFER, 0, px);
    gl.bindBuffer(G.PIXEL_PACK_BUFFER, null);
    gl.deleteBuffer(buffer);
    batch.forEach(({ q, i, j }, n) => {
      const tile = q.tiles.get(`${i},${j}`);
      if (!tile) return;
      const [u, v] = [(n % SHEET) * SIDE, Math.floor(n / SHEET) * SIDE];
      const found = [];
      let [low, high] = [Infinity, -Infinity];
      for (let b = 0; b < SIDE; b++) {
        for (let a = 0; a < SIDE; a++) {
          const k = ((v + b) * SIDE * SHEET + u + a) * 4;
          const size = px[k];
          if (!(size > 0)) continue;
          const [ci, cj] = [i * SIDE + a, j * SIDE + b];
          const h = hash2(ci + q.seed, cj + q.seed);
          const w = hash2(cj * 3 + 77, ci + q.seed);
          const x = (a + 0.5 + ((h & 0xffff) / 65535 - 0.5) * 0.86) * q.gap;
          const z = (b + 0.5 + ((h >>> 16) / 65535 - 0.5) * 0.86) * q.gap;
          // Where it is, how big, how it is turned; the slope, its own shade, and which of its kind.
          found.push([x, z, size, ((w & 1023) / 1024) * 6.2832, px[k + 1], px[k + 2], ((w >>> 10) & 1023) / 1024, (w >>> 20) % q.kind.meshes.length]);
          low = Math.min(low, px[k + 3]);
          high = Math.max(high, px[k + 3]);
        }
      }
      tile.n = found.length;
      if (!tile.n) return;
      tile.low = low;
      tile.high = high;
      tile.places = Float32Array.from(found.flat());
      tile.buffer = gl.createBuffer();
      gl.bindBuffer(G.ARRAY_BUFFER, tile.buffer);
      gl.bufferData(G.ARRAY_BUFFER, tile.places, G.STATIC_DRAW);
      tile.vaos = new Map();
    });
  }

  // --- choosing what to draw ------------------------------------------------------------------------------

  let far = []; // whole tiles, drawn as they are
  function push(list, places, k, x, z) {
    if ((list.n + 1) * EACH > list.data.length) {
      const bigger = new Float32Array(list.data.length * 2);
      bigger.set(list.data);
      list.data = bigger;
    }
    const at = list.n * EACH;
    for (let i = 0; i < EACH; i++) list.data[at + i] = places[k + i];
    list.data[at] = x;
    list.data[at + 1] = z;
    list.n += 1;
  }
  function select(eye, base, planes) {
    far = [];
    const seen = (x0, y0, z0, x1, y1, z1, spare) => planes.every(([a, b, c, d]) => a * (a > 0 ? x1 : x0) + b * (b > 0 ? y1 : y0) + c * (c > 0 ? z1 : z0) + d + spare * Math.hypot(a, b, c) > 0);
    for (const q of spreads.values()) {
      const { plan, size } = q.kind;
      const lods = q.lists[0].length;
      for (const v of q.lists) for (const l of v) l.n = 0;
      if (!q.used) continue;
      const across = q.gap * SIDE;
      const tall = Math.max(...size.map((s) => s[1])) * plan.size[1];
      const near = plan.near.map((d) => d * share);
      for (const t of q.tiles.values()) {
        if (!t.n) continue;
        const [x0, z0] = [t.i * across - base[0], t.j * across - base[1]];
        const dx = Math.max(x0 - eye[0], 0, eye[0] - x0 - across);
        const dz = Math.max(z0 - eye[2], 0, eye[2] - z0 - across);
        const d = Math.hypot(dx, dz);
        if (d > q.reach || !seen(x0, t.low - 1, z0, x0 + across, t.high + tall, z0 + across, d < 120 ? 45 : 2)) continue;
        if (d > near[near.length - 1] * 1.1) {
          far.push({ q, t, at: [x0, z0] });
          continue;
        }
        const P = t.places;
        for (let k = 0; k < P.length; k += EACH) {
          const [x, z] = [x0 + P[k], z0 + P[k + 1]];
          const e = Math.hypot(x - eye[0], z - eye[2]) * (0.92 + 0.16 * P[k + 6]);
          let lod = 0;
          while (lod < lods - 1 && e > near[lod]) lod++;
          push(q.lists[plan.far && lod === lods - 1 ? 0 : P[k + 7]][lod], P, k, x, z);
        }
      }
      for (const v of q.lists) {
        for (const l of v) {
          if (!l.n) continue;
          gl.bindBuffer(G.ARRAY_BUFFER, l.buffer);
          gl.bufferData(G.ARRAY_BUFFER, l.data.subarray(0, l.n * EACH), G.DYNAMIC_DRAW);
        }
      }
    }
  }

  // --- drawing --------------------------------------------------------------------------------------------

  const vaoFor = (holder, mesh, places) => {
    if (!holder.vaos.has(mesh)) holder.vaos.set(mesh, join(mesh, places));
    gl.bindVertexArray(holder.vaos.get(mesh));
  };
  function dress(q) {
    const { plan } = q.kind;
    kit.set('uPlant', q.color ? linear(q.color) : linear(plan.color));
    kit.set('uPlantBark', linear(plan.bark));
    kit.set('uPlantMore', [plan.thin, plan.green ? 1 : 0, q.kind.name === 'tussock' || q.kind.name === 'stone' ? 1 : 0, q.kind.name === 'stone' ? 1 : 0]);
    kit.set('uSpan', [q.reach * 0.72, q.reach, 0, 0]);
  }
  /**
   * Draws everything chosen. `solid` and `flat_` name the programs for meshes and for far-away
   * pictures; `ready` gives a program what it needs. `rough` uses simpler meshes, for shadows.
   */
  function draw(solid, flat_, ready, { rough = false, within = Infinity, pictures = true } = {}) {
    const meshes = [];
    const cards = [];
    for (const q of spreads.values()) {
      const { plan } = q.kind;
      if (!q.used || (rough && within > 100 && !plan.far)) continue; // grass is too small for the far shadow map
      q.lists.forEach((v, i) => v.forEach((l, lod) => {
        if (!l.n) return;
        if (plan.far && lod === v.length - 1) cards.push({ q, l, n: l.n, at: [0, 0] });
        else if (!(rough && lod && plan.near[lod - 1] * share > within)) meshes.push({ q, l, mesh: q.kind.meshes[i][Math.min(q.kind.meshes[i].length - 1, rough ? Math.max(1, lod) : lod)], n: l.n, at: [0, 0] });
      }));
    }
    for (const { q, t, at } of far) {
      if (q.kind.plan.far) cards.push({ q, l: t, n: t.n, at });
      else if (!rough) meshes.push({ q, l: t, mesh: q.kind.meshes[(t.i * 7 + t.j * 13) & 1].at(-1), n: t.n, at });
    }
    gl.disable(G.CULL_FACE);
    if (meshes.length) {
      kit.use(solid);
      ready();
      kit.bind('uLeaves', leafTexture());
      for (const { q, l, mesh, n, at } of meshes) {
        dress(q);
        kit.set('uTileAt', at);
        vaoFor(l, mesh, l.buffer);
        gl.drawElementsInstanced(G.TRIANGLES, mesh.count, G.UNSIGNED_SHORT, 0, n);
      }
    }
    if (cards.length && pictures) {
      kit.use(flat_);
      ready();
      const mark = kit.mark();
      for (const { q, l, n, at } of cards) {
        kit.mark(mark);
        kit.bind('uFarColor', q.kind.pictures[0]);
        kit.bind('uFarWay', q.kind.pictures[1]);
        dress(q);
        kit.set('uFarSize', [...q.kind.size.flat(), ...Array(8 - q.kind.size.length * 2).fill(1)]);
        kit.set('uFarRows', q.kind.size.length);
        kit.set('uTileAt', at);
        vaoFor(l, null, l.buffer);
        gl.drawArraysInstanced(G.TRIANGLE_STRIP, 0, 4, n);
      }
    }
    gl.enable(G.CULL_FACE);
  }

  return {
    shape,
    /** The programs that these things are placed and drawn with. */
    programs(list) {
      for (const s of list) if (PLANTS[s.kind]) whereOf(s);
      return [placing(), 'plant', 'plantPrepass', 'plantShadow', 'plantPaint', 'far', 'farPrepass', 'farShadow'];
    },
    update(list, eye, base, planes, snowline, water, vistaKit) {
      wet = water;
      for (const q of spreads.values()) q.used = false;
      list.forEach((s, i) => PLANTS[s.kind] && spreadFor(s, i, snowline));
      collect();
      ask(eye, base, vistaKit);
      select(eye, base, planes);
    },
    draw,
    remove() {
      for (const q of spreads.values()) {
        for (const t of q.tiles.values()) if (t.buffer) [gl.deleteBuffer(t.buffer), t.vaos.forEach((v) => gl.deleteVertexArray(v))];
        for (const v of q.lists) for (const l of v) [gl.deleteBuffer(l.buffer), l.vaos.forEach((x) => gl.deleteVertexArray(x))];
      }
      for (const k of kinds.values()) {
        for (const list of k.meshes) for (const m of list) [gl.deleteBuffer(m.vertices), gl.deleteBuffer(m.ib)];
        for (const t of [...k.dyed.values()].flat()) gl.deleteTexture(t);
      }
      if (leaves) gl.deleteTexture(leaves);
      gl.deleteTexture(sheet);
      gl.deleteFramebuffer(sheetTo);
    },
  };
}
const FULL = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
let serial = 0;
