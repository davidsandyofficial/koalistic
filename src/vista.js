// Draws endless land. Heights are worked out on the graphics card into a stack of square
// pictures, each covering twice as much ground as the one before, all centred on the camera.
// When the camera moves, only the strips that come into view are worked out.

import { heightCode } from './glsl.js';

const TEXEL = 0.25; // metres between heights in the finest picture
const CELL = TEXEL * 2; // metres between corners of the finest mesh
const PATCH = 8; // cells along one piece of the mesh
const STEP = 16; // texels the pictures move by at a time
const BASE = 4096; // everything is drawn relative to a place this far apart at most
export const RINGS = 12; // the most pictures a stack can have

/** Shared by every program that needs to know about the land. */
export const LAND_LOOKUP = `
uniform highp sampler2DArray uLandC; // height in two parts, metres below the edge of the shade, open sky
uniform vec4 uRing[${RINGS}]; // 1 / metres across, where the camera's base falls in it, metres per texel
uniform vec4 uRings; // how many, how far the first one reaches, texels across, 1 if there is land
vec4 landC(int k, vec2 p) { return textureLod(uLandC, vec3(p * uRing[k].x + uRing[k].yz, float(k)), 0.0); }
int ringFor(vec2 p, vec2 eye) { return int(clamp(ceil(log2(max(distance(p, eye), 1.0) / uRings.y)), 0.0, uRings.x - 1.0)); }
`;
/** Sun and sky that hills leave for everything else. */
export const LAND_LIGHT = `
/** How much of the sun and of the sky hills leave at a place. */
vec2 behindHills(vec3 p, vec3 eye) {
  if (uRings.w < 0.5) return vec2(1.0);
  vec4 c = landC(ringFor(p.xz, eye.xz), p.xz);
  float under = c.x + c.y + c.z - p.y;
  return vec2(smoothstep(0.35, -0.35, under / (1.0 + 0.02 * distance(p, eye))), c.w);
}
/** The share of a line of sight that is in the sun. */
float sunnyAir(vec3 eye, vec3 dir, float far, float jitter) {
  if (uRings.w < 0.5) return 1.0;
  float sum = 0.0;
  const int N = 9;
  for (int i = 0; i < N; i++) {
    float t = (float(i) + jitter) / float(N);
    vec3 q = eye + dir * far * t;
    vec4 c = landC(min(int(uRings.x) - 1, ringFor(q.xz, eye.xz) + 1), q.xz);
    float under = c.x + c.y + c.z - q.y;
    sum += smoothstep(30.0, -30.0, under);
  }
  return sum / float(N);
}
`;

const HEAD = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
`;
const RAW = (height, land) => `${HEAD}
uniform ivec2 uFrom; // which point of the land the corner of this rectangle is
uniform float uTexel;
uniform ivec2 uAt;
out vec4 color;
${heightCode(height, land)}
vec2 split(float h) { float big = floor(h / 4.0 + 0.5) * 4.0; return vec2(big, h - big); }
void main() {
  vec2 p = vec2(ivec2(gl_FragCoord.xy) - uAt + uFrom) * uTexel;
  float h = land_(p, uTexel);
  float patch_ = noise_(p.x / 140.0, p.y / 140.0) * 0.6 + noise_(p.x / 37.0, p.y / 37.0) * 0.4 + (uTexel < 8.0 ? noise_(p.x / 9.0, p.y / 9.0) * 0.25 : 0.0);
  color = vec4(split(h), clamp(road_(p).x, -200.0, 200.0), patch_);
}`;
const LOOK = `${HEAD}
uniform sampler2DArray uRaw;
uniform ivec2 uFrom, uAt;
uniform float uLevel, uTexel, uSize;
uniform vec4 uRing[${RINGS}], uRings;
uniform vec2 uMiddle; // the middle of this picture, seen from the base
uniform ivec2 uBaseAt; // the base, in texels
uniform vec3 uSunDir;
layout(location = 0) out vec4 oSlope;
layout(location = 1) out vec4 oLight;
float raw(int k, vec2 p) { vec4 c = textureLod(uRaw, vec3(p * uRing[k].x + uRing[k].yz, float(k)), 0.0); return c.x + c.y; }
int ringAt(vec2 p) { // the finest picture that surely covers this place
  vec2 d = abs(p - uMiddle); return int(clamp(ceil(log2(max(max(d.x, d.y), 1.0) / (uSize * ${(0.44 * TEXEL).toFixed(3)}))), uLevel, uRings.x - 1.0)); }
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy); int k = int(uLevel); int n = int(uSize);
  vec4 c = texelFetch(uRaw, ivec3(at, k), 0);
  float h = c.x + c.y;
  #define NEAR(a, b) dot(texelFetch(uRaw, ivec3((at + ivec2(a, b) + n) % n, k), 0).xy, vec2(1.0))
  float r = NEAR(1, 0), l = NEAR(-1, 0), d = NEAR(0, 1), u = NEAR(0, -1);
  vec2 slope = vec2(r - l, d - u) / (2.0 * uTexel);
  vec2 p = vec2(at - uAt + uFrom - uBaseAt) * uTexel;
  // Follow the way to the sun and see how far above it the hills in between stand.
  float flat_ = max(1e-3, length(uSunDir.xz)); vec2 way = uSunDir.xz / flat_; float climb = uSunDir.y / flat_;
  float shade = -60.0;
  float t = uTexel * 1.5;
  for (int i = 0; i < 44 && t < 14000.0; i++) {
    vec2 q = p + way * t;
    float over = raw(ringAt(q), q) - h - t * climb;
    shade = max(shade, over - uTexel * 0.1);
    t = t * 1.16 + uTexel * 0.7;
  }
  // Look around for how much of the sky the hills hide.
  float open = 0.0;
  for (int a = 0; a < 8; a++) {
    float turn = (float(a) + 0.5) * 0.7853982; vec2 dir = vec2(cos(turn), sin(turn));
    float high = max(0.0, dot(slope, dir)); float s = uTexel * 2.0;
    for (int i = 0; i < 7; i++) { vec2 q = p + dir * s; high = max(high, (raw(ringAt(q), q) - h) / s); s *= 2.4; }
    open += 1.0 / (1.0 + high * high); // the share of light from the sky above that slope
  }
  oSlope = vec4(slope, c.zw);
  oLight = vec4(c.xy, clamp(shade, -60.0, 2000.0), open / 8.0);
}`;
const FULL = `${HEAD}
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;

/** The mesh: square pieces that slide their odd corners away as they near the next size up. */
export const LAND_VERTEX = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
invariant gl_Position;
${LAND_LOOKUP}
layout(location = 0) in vec3 aPiece; // corner, seen from the base, and which size it is
uniform mat4 uView, uViewBefore;
uniform vec3 uEye;
uniform float uSlide; // where sliding starts, as a share of the reach
out vec3 vWorld;
out vec4 vNow, vWas;
out float vMix;
flat out int vRing;
void main() {
  int k = int(aPiece.z);
  vec2 g = vec2(gl_VertexID % ${PATCH + 1}, gl_VertexID / ${PATCH + 1});
  float cell = ${CELL.toFixed(2)} * float(1 << k);
  vec2 p = aPiece.xy + g * cell;
  float far = distance(p, uEye.xz) / (uRings.y * float(1 << k));
  bool last = k + 1 >= int(uRings.x);
  float m = last ? 0.0 : clamp((far - uSlide) / (0.985 - uSlide), 0.0, 1.0);
  p -= mod(g, 2.0) * cell * m;
  vec4 a = landC(k, p); float h = a.x + a.y;
  if (m > 0.0) { vec4 b = landC(k + 1, p); h = mix(h, b.x + b.y, m); }
  vWorld = vec3(p.x, h, p.y); vMix = m; vRing = k;
  vNow = uView * vec4(vWorld, 1.0);
  vWas = uViewBefore * vec4(vWorld, 1.0);
  gl_Position = vNow;
}`;

/**
 * @param {WebGL2RenderingContext} gl
 * @param {object} kit the renderer's own helpers
 * @param {object} shape a landscape
 * @param {{ size: number, rings: number }} level how fine and how far
 */
export function createVista(gl, kit, shape, level, surveyOf) {
  const G = gl;
  const N = level.size;
  const rings = level.rings;
  const reach = (N / 4 - STEP / 2 - PATCH * 2 * Math.SQRT2) * CELL; // how far the finest pieces go
  const slide = Math.max(0.7, (1 + (PATCH * 2 * Math.SQRT2 * CELL) / reach) / 2 + 0.01);
  const id = `land${(serial += 1)}`;
  kit.define(`${id}raw`, [FULL, RAW({ names: shape.names, depth: shape.depth, width: shape.width }, { surveys: shape.source.surveys, text: shape.source.text })]);
  kit.define(`${id}look`, [FULL, LOOK]);
  const stack = () => kit.texture(N, N, G.RGBA16F, { target: G.TEXTURE_2D_ARRAY, layers: rings, wrap: G.REPEAT });
  const raw = stack();
  const slopes = stack();
  const light = stack();
  const frameFor = (list, k) => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(G.FRAMEBUFFER, f);
    list.forEach((t, i) => gl.framebufferTextureLayer(G.FRAMEBUFFER, G.COLOR_ATTACHMENT0 + i, t, 0, k));
    gl.drawBuffers(list.map((_, i) => G.COLOR_ATTACHMENT0 + i));
    return f;
  };
  const rawTo = Array.from({ length: rings }, (_, k) => frameFor([raw], k));
  const lookTo = Array.from({ length: rings }, (_, k) => frameFor([slopes, light], k));
  const surveys = shape.source.surveys.map((name) => {
    const s = surveyOf(name);
    const t = kit.texture(s.cols, s.rows, G.R32F, { filter: G.NEAREST });
    gl.pixelStorei(G.UNPACK_ALIGNMENT, 4);
    gl.texSubImage2D(G.TEXTURE_2D, 0, 0, 0, s.cols, s.rows, G.RED, G.FLOAT, s.heights);
    return { t, box: [s.cell, s.cols, s.rows] };
  });

  // The mesh of one piece, and a list of where each piece goes.
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const list = gl.createBuffer();
  gl.bindBuffer(G.ARRAY_BUFFER, list);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, G.FLOAT, false, 12, 0);
  gl.vertexAttribDivisor(0, 1);
  const index = [];
  for (let j = 0; j < PATCH; j++) {
    for (let i = 0; i < PATCH; i++) {
      const a = j * (PATCH + 1) + i;
      // Turned so that both ways of cutting a square meet the corners that slide.
      index.push(a, a + PATCH + 1, a + 1, a + 1, a + PATCH + 1, a + PATCH + 2);
    }
  }
  const ib = gl.createBuffer();
  gl.bindBuffer(G.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(G.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), G.STATIC_DRAW);

  const middles = Array(rings).fill(null); // texel in the middle of each picture
  const stale = Array(rings).fill(false); // pictures whose light is out of date
  let base = null;
  let sun = null;
  let pieces = new Float32Array(3 * 1024);
  let count = 0;
  const texel = (k) => TEXEL * 2 ** k;
  const ringValues = () => {
    const out = new Float32Array(RINGS * 4);
    for (let k = 0; k < rings; k++) {
      const across = N * texel(k);
      const wrap = (v) => v / across - Math.floor(v / across) + 0.5 / N;
      out.set([1 / across, wrap(base[0]), wrap(base[1]), texel(k)], k * 4);
    }
    return out;
  };
  let ringList = null;
  const common = () => {
    kit.set('uRing', ringList);
    kit.set('uRings', [rings, reach, N, 1]);
  };

  /** Draws a rectangle of texels, given in world counts, cut where the picture wraps around. */
  function rectangle(k, i0, i1, j0, j1) {
    const cut = (a, b) => {
      const out = [];
      for (let s = a; s < b;) {
        const at = ((s % N) + N) % N;
        const n = Math.min(b - s, N - at);
        out.push([s, at, n]);
        s += n;
      }
      return out;
    };
    for (const [x, u, w] of cut(i0, i1)) {
      for (const [z, v, h] of cut(j0, j1)) {
        gl.viewport(0, 0, N, N);
        gl.scissor(u, v, w, h);
        kit.set('uFrom', [x, z]);
        kit.set('uAt', [u, v]);
        kit.triangle();
      }
    }
  }
  function drawRaw(k, ...box) {
    kit.use(`${id}raw`);
    gl.bindFramebuffer(G.FRAMEBUFFER, rawTo[k]);
    kit.set('uTexel', texel(k));
    surveys.forEach((s, i) => {
      kit.bind(`uSurvey${i}`, s.t);
      kit.set(`uSurveyBox${i}`, s.box);
    });
    rectangle(k, ...box);
  }
  function drawLook(k, ...box) {
    kit.use(`${id}look`);
    gl.bindFramebuffer(G.FRAMEBUFFER, lookTo[k]);
    kit.bind('uRaw', raw, G.TEXTURE_2D_ARRAY);
    common();
    kit.set('uLevel', k);
    kit.set('uTexel', texel(k));
    kit.set('uSize', N);
    kit.set('uMiddle', [middles[k][0] * texel(k) - base[0], middles[k][1] * texel(k) - base[1]]);
    kit.set('uBaseAt', [base[0] / texel(k), base[1] / texel(k)]);
    kit.set('uSunDir', sun);
    const [ci, cj] = middles[k];
    const H = N / 2;
    rectangle(k, Math.max(ci - H, box[0]), Math.min(ci + H, box[1]), Math.max(cj - H, box[2]), Math.min(cj + H, box[3]));
  }

  // Rough bounds of the land under a square, for leaving out what the camera can't see.
  const bounds = new Map();
  function boundsOf(x, z, across) {
    const key = `${x},${z},${across}`;
    let b = bounds.get(key);
    if (!b) {
      if (bounds.size > 60000) bounds.clear();
      const X = x + base[0];
      const Z = z + base[1];
      const hs = [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]].map(([i, j]) => shape.height(X + i * across, Z + j * across));
      const [low, high] = [Math.min(...hs), Math.max(...hs)];
      const spare = shape.depth * 1.6 + (high - low) * 0.8 + across * 0.12 + 4;
      bounds.set(key, (b = [low - spare, high + spare]));
    }
    return b;
  }

  return {
    shape,
    /** Where the drawing is measured from, in metres across the land. */
    get base() {
      return base;
    },
    /** Picks a new base when the camera has gone far. Returns how far it moved, or null. */
    rebase(eye) {
      if (base && Math.abs(eye[0] - base[0]) < BASE && Math.abs(eye[2] - base[1]) < BASE) return null;
      const next = [Math.round(eye[0] / BASE) * BASE, Math.round(eye[2] / BASE) * BASE];
      const moved = base ? [next[0] - base[0], 0, next[1] - base[1]] : [next[0], 0, next[1]];
      base = next;
      bounds.clear();
      ringList = ringValues();
      return moved;
    },
    /** Works out the land that has come into view. `eye` is seen from the base. */
    update(eye, sunDir) {
      gl.disable(G.DEPTH_TEST);
      gl.disable(G.CULL_FACE);
      gl.disable(G.BLEND);
      gl.enable(G.SCISSOR_TEST);
      if (!sun || sun[0] * sunDir[0] + sun[1] * sunDir[1] + sun[2] * sunDir[2] < 0.99997) {
        sun = sunDir.slice();
        stale.fill(true);
      }
      const H = N / 2;
      const jobs = [];
      for (let k = rings - 1; k >= 0; k--) {
        const t = texel(k);
        const next = [0, 1].map((a) => Math.round((eye[a * 2] + base[a]) / t / STEP) * STEP);
        const was = middles[k];
        if (was && was[0] === next[0] && was[1] === next[1]) continue;
        middles[k] = next;
        const [dx, dz] = was ? [next[0] - was[0], next[1] - was[1]] : [N, N];
        const fresh = [];
        if (Math.abs(dx) >= N || Math.abs(dz) >= N) {
          fresh.push([next[0] - H, next[0] + H, next[1] - H, next[1] + H]);
          stale[k] = true;
        } else {
          if (dx) fresh.push(dx > 0 ? [was[0] + H, next[0] + H, next[1] - H, next[1] + H] : [next[0] - H, was[0] - H, next[1] - H, next[1] + H]);
          if (dz) fresh.push([Math.max(was[0], next[0]) - H, Math.min(was[0], next[0]) + H, ...(dz > 0 ? [was[1] + H, next[1] + H] : [next[1] - H, was[1] - H])]);
        }
        for (const box of fresh) {
          drawRaw(k, ...box);
          jobs.push([k, box]);
        }
      }
      for (const [k, box] of jobs) if (!stale[k]) drawLook(k, box[0] - 1, box[1] + 1, box[2] - 1, box[3] + 1);
      // Light that is out of date is redone a picture at a time, unless none has been done yet.
      let left = this.ready ? 1 : rings;
      for (let k = 0; k < rings && left; k++) {
        if (!stale[k]) continue;
        drawLook(k, -Infinity, Infinity, -Infinity, Infinity);
        stale[k] = false;
        left--;
      }
      this.ready = true;
      gl.disable(G.SCISSOR_TEST);
    },
    /** Lists the pieces of mesh that this view shows. `planes` are the sides of the view. */
    select(eye, planes) {
      count = 0;
      const visit = (x, z, k) => {
        const across = PATCH * CELL * 2 ** k;
        const dx = Math.max(x - eye[0], 0, eye[0] - x - across);
        const dz = Math.max(z - eye[2], 0, eye[2] - z - across);
        const near = Math.sqrt(dx * dx + dz * dz);
        if (k === rings - 1 && near > reach * 2 ** k) return;
        const [low, high] = boundsOf(x, z, across);
        for (const [a, b, c, d] of planes) {
          if (a * (a > 0 ? x + across : x) + b * (b > 0 ? high : low) + c * (c > 0 ? z + across : z) + d < 0) return;
        }
        if (k > 0 && near < reach * 2 ** (k - 1)) {
          const h = across / 2;
          visit(x, z, k - 1);
          visit(x + h, z, k - 1);
          visit(x, z + h, k - 1);
          visit(x + h, z + h, k - 1);
          return;
        }
        if (count * 3 + 3 > pieces.length) pieces = Float32Array.from({ length: pieces.length * 2 }, (_, i) => pieces[i] ?? 0);
        pieces.set([x, z, k], count * 3);
        count++;
      };
      const top = PATCH * CELL * 2 ** (rings - 1);
      const far = Math.ceil((reach * 2 ** (rings - 1)) / top) + 1;
      const [ci, cj] = [Math.floor(eye[0] / top), Math.floor(eye[2] / top)];
      for (let j = cj - far; j <= cj + far; j++) for (let i = ci - far; i <= ci + far; i++) visit(i * top, j * top, rings - 1);
      gl.bindBuffer(G.ARRAY_BUFFER, list);
      gl.bufferData(G.ARRAY_BUFFER, pieces.subarray(0, count * 3), G.DYNAMIC_DRAW);
      return count;
    },
    draw() {
      gl.bindVertexArray(vao);
      gl.drawElementsInstanced(G.TRIANGLES, index.length, G.UNSIGNED_SHORT, 0, count);
    },
    /** Gives the program in use what LAND_LOOKUP needs. */
    share() {
      common();
      kit.bind('uLandC', light, G.TEXTURE_2D_ARRAY);
      kit.set('uSlide', slide);
    },
    shareSurveys() {
      surveys.forEach((s, i) => {
        kit.bind(`uSurvey${i}`, s.t);
        kit.set(`uSurveyBox${i}`, s.box);
      });
    },
    shareSlopes: () => kit.bind('uLandB', slopes, G.TEXTURE_2D_ARRAY),
    /** Metres across the land that repeat every `every` metres, seen from the base. */
    wrap: (every) => base.map((v) => v - Math.floor(v / every) * every),
    get far() {
      return reach * 2 ** (rings - 1);
    },
    remove() {
      for (const t of [raw, slopes, light, ...surveys.map((s) => s.t)]) gl.deleteTexture(t);
      for (const f of [...rawTo, ...lookTo]) gl.deleteFramebuffer(f);
      gl.deleteVertexArray(vao);
      gl.deleteBuffer(list);
      gl.deleteBuffer(ib);
    },
  };
}
let serial = 0;
