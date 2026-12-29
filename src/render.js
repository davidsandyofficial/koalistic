// Draws a scene (see scene.js) in real time on a WebGL 2 canvas.
//
// Each frame: shadow maps, a first pass for depth and direction, gaps between things, light,
// glass and water, then smoothing over time, bloom, focus and film.

import { layOf, makeMesh } from './mesh.js';
import { lensFor, originOf } from './scene.js';
import { PROGRAMS } from './shaders.js';
import { shapeKey } from './shapes.js';
import { whitecaps } from './water.js';
import { PUFF, SKY_H, SKY_W, cloudBlock, cloudWind, mainLight, makeSky, stormOf, sunThrough, warmth } from './sky.js';
import { surveyOf } from './land.js';
import { growPattern } from './textures.js';
import { createScatter } from './scatter.js';
import { createVista } from './vista.js';

const NEAR = 0.08;
const DEEP = 260; // metres from near to far in every sun shadow map
const DEEP_LAND = 900; // the same where there are hills, which need longer shadows
const LEVELS = {
  low: { tier: 0, shadow: 1024, texture: 256, shade: 3, blades: 100, scale: 0.85, shafts: 0, bloom: 5, focus: false, dome: [1024, 512], vista: { size: 256, rings: 10 } },
  medium: { tier: 1, shadow: 1536, texture: 512, shade: 4, blades: 220, scale: 1, shafts: 1, bloom: 6, focus: true, dome: [2048, 1024], vista: { size: 512, rings: 9 } },
  high: { tier: 2, shadow: 2048, texture: 512, shade: 6, blades: 360, scale: 1, shafts: 1, bloom: 6, focus: true, dome: [3072, 1536], vista: { size: 768, rings: 9 } },
};
const NEAR_LAND = new Set(['forward', 'grass', 'glass', 'water', 'puffs']); // programs that hills can shade
export const qualityNames = Object.keys(LEVELS);

// --- 4 by 4 matrices, stored by columns as WebGL wants them -----------------------------------

const times = (a, b) => {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3];
  return o;
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export function lookAt(eye, target, lean = 0) {
  let f = unit(sub(target, eye));
  if (Math.abs(f[1]) > 0.9999) f = unit([f[0] + 1e-3, f[1], f[2]]);
  let r = unit(cross(f, [0, 1, 0]));
  let u = cross(r, f);
  if (lean) {
    const [c, s] = [Math.cos(lean), Math.sin(lean)];
    [r, u] = [r.map((v, i) => v * c - u[i] * s), u.map((v, i) => v * c + r[i] * s)];
  }
  return [r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -dot(r, eye), -dot(u, eye), dot(f, eye), 1];
}
/** A lens with no far limit: `lens` is the focal length for a full-frame camera, in metres. */
export function lensMatrix(lens, aspect) {
  // The longer side of the picture gets the longer side of the film.
  const half = 0.018 / lens;
  const [w, h] = aspect >= 1 ? [half, half / aspect] : [half * Math.max(0.62, aspect), (half * Math.max(0.62, aspect)) / aspect];
  return [1 / w, 0, 0, 0, 0, 1 / h, 0, 0, 0, 0, -1, -1, 0, 0, -2 * NEAR, 0];
}
const flat = (w, near, far) => [2 / w, 0, 0, 0, 0, 2 / w, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1];
function inverse(m) {
  const o = new Float64Array(16);
  const a = [m[0] * m[5] - m[1] * m[4], m[0] * m[6] - m[2] * m[4], m[0] * m[7] - m[3] * m[4], m[1] * m[6] - m[2] * m[5], m[1] * m[7] - m[3] * m[5], m[2] * m[7] - m[3] * m[6]];
  const b = [m[8] * m[13] - m[9] * m[12], m[8] * m[14] - m[10] * m[12], m[8] * m[15] - m[11] * m[12], m[9] * m[14] - m[10] * m[13], m[9] * m[15] - m[11] * m[13], m[10] * m[15] - m[11] * m[14]];
  const d = 1 / (a[0] * b[5] - a[1] * b[4] + a[2] * b[3] + a[3] * b[2] - a[4] * b[1] + a[5] * b[0]);
  o[0] = (m[5] * b[5] - m[6] * b[4] + m[7] * b[3]) * d;
  o[1] = (m[2] * b[4] - m[1] * b[5] - m[3] * b[3]) * d;
  o[2] = (m[13] * a[5] - m[14] * a[4] + m[15] * a[3]) * d;
  o[3] = (m[10] * a[4] - m[9] * a[5] - m[11] * a[3]) * d;
  o[4] = (m[6] * b[2] - m[4] * b[5] - m[7] * b[1]) * d;
  o[5] = (m[0] * b[5] - m[2] * b[2] + m[3] * b[1]) * d;
  o[6] = (m[14] * a[2] - m[12] * a[5] - m[15] * a[1]) * d;
  o[7] = (m[8] * a[5] - m[10] * a[2] + m[11] * a[1]) * d;
  o[8] = (m[4] * b[4] - m[5] * b[2] + m[7] * b[0]) * d;
  o[9] = (m[1] * b[2] - m[0] * b[4] - m[3] * b[0]) * d;
  o[10] = (m[12] * a[4] - m[13] * a[2] + m[15] * a[0]) * d;
  o[11] = (m[9] * a[2] - m[8] * a[4] - m[11] * a[0]) * d;
  o[12] = (m[5] * b[1] - m[4] * b[3] - m[6] * b[0]) * d;
  o[13] = (m[0] * b[3] - m[1] * b[1] + m[2] * b[0]) * d;
  o[14] = (m[13] * a[1] - m[12] * a[3] - m[14] * a[0]) * d;
  o[15] = (m[8] * a[3] - m[9] * a[1] + m[10] * a[0]) * d;
  return o;
}
const linear = (hex) => [1, 3, 5].map((i) => {
  const v = parseInt(hex.slice(i, i + 2), 16) / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
});
const halton = (i, b) => {
  let [f, r] = [1, 0];
  for (let n = i; n > 0; n = Math.floor(n / b)) {
    f /= b;
    r += f * (n % b);
  }
  return r;
};

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{ find: (name: string) => object, models?: Map, quality?: string, patient?: boolean }} options patient: leave
 *   out rain, glass and the like for the moment they take to get ready, instead of holding up the page
 */
export function createRenderer(canvas, { find, models = new Map(), quality = 'medium', patient = false }) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
  if (!gl) throw new Error('This browser has no WebGL 2, which 3D games need.');
  const wide = gl.getExtension('EXT_color_buffer_float');
  if (!wide && !gl.getExtension('EXT_color_buffer_half_float')) throw new Error('This device can\'t draw to the high-range pictures that 3D games need.');
  gl.getExtension('OES_texture_float_linear');
  const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
  const G = gl;
  let level = LEVELS[quality] ?? LEVELS.medium;
  let { scale } = level;

  // --- programs ----------------------------------------------------------------------------------

  const programs = new Map();
  let using = null;
  let unitNext = 0;
  const extra = new Map();
  let vista = null; // endless land, when the game has some
  // Getting a program ready can take a graphics driver seconds. Most can do it on the side, several at once, if
  // nobody asks about the result too early, so programs are started long before they are used.
  const aside = gl.getExtension('KHR_parallel_shader_compile');
  function begin(plain) {
    const name = vista && NEAR_LAND.has(plain) ? `${plain} by land` : plain;
    let p = programs.get(name);
    if (!p) {
      let [v, f] = PROGRAMS[plain] ?? extra.get(plain);
      f = f.replace('\n', `\n#define uTier ${level.tier}.0\n${name === plain ? '' : '#define LAND 1\n'}`);
      const id = gl.createProgram();
      for (const [type, text] of [[G.VERTEX_SHADER, v], [G.FRAGMENT_SHADER, f]]) {
        const s = gl.createShader(type);
        gl.shaderSource(s, text);
        gl.compileShader(s);
        gl.attachShader(id, s);
        gl.deleteShader(s);
      }
      gl.linkProgram(id);
      programs.set(name, (p = { name, id, at: null }));
    }
    return p;
  }
  /** Starts a program, and says whether it can be used without waiting. */
  function done(plain) {
    const p = begin(plain);
    return Boolean(p.at) || !aside || gl.isContextLost() || gl.getProgramParameter(p.id, aside.COMPLETION_STATUS_KHR);
  }
  const ready = (plain) => !patient || done(plain);
  function use(plain) {
    const p = begin(plain);
    if (!p.at) {
      const { id, name } = p;
      if (!gl.getProgramParameter(id, G.LINK_STATUS) && !gl.isContextLost()) {
        const logs = gl.getAttachedShaders(id).map((s) => gl.getShaderInfoLog(s)).join('');
        throw new Error(`the graphics program "${name}" did not build: ${logs || gl.getProgramInfoLog(id)}`);
      }
      const at = (p.at = new Map());
      const n = gl.getProgramParameter(id, G.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) {
        const u = gl.getActiveUniform(id, i);
        at.set(u.name.replace('[0]', ''), { at: gl.getUniformLocation(id, u.name), type: u.type });
      }
    }
    gl.useProgram(p.id);
    using = p;
    unitNext = 0;
    return p;
  }
  function set(name, value) {
    const u = using.at.get(name);
    if (!u) return;
    switch (u.type) {
      case G.FLOAT: return Array.isArray(value) || ArrayBuffer.isView(value) ? gl.uniform1fv(u.at, value) : gl.uniform1f(u.at, value);
      case G.INT: return gl.uniform1i(u.at, value);
      case G.INT_VEC2: return gl.uniform2iv(u.at, value);
      case G.FLOAT_VEC2: return gl.uniform2fv(u.at, value);
      case G.FLOAT_VEC3: return gl.uniform3fv(u.at, value);
      case G.FLOAT_VEC4: return gl.uniform4fv(u.at, value);
      case G.FLOAT_MAT4: return gl.uniformMatrix4fv(u.at, false, value);
      default: return undefined;
    }
  }
  function bind(name, texture, target = G.TEXTURE_2D, sampler = null) {
    const u = using.at.get(name);
    if (!u) return;
    const n = unitNext++;
    gl.activeTexture(G.TEXTURE0 + n);
    gl.bindTexture(target, texture);
    gl.bindSampler(n, sampler);
    gl.uniform1i(u.at, n);
  }

  // --- textures and targets --------------------------------------------------------------------------

  function texture(w, h, format, { filter = G.LINEAR, wrap = G.CLAMP_TO_EDGE, levels = 1, target = G.TEXTURE_2D, layers = 0 } = {}) {
    const t = gl.createTexture();
    gl.activeTexture(G.TEXTURE0 + 31);
    gl.bindTexture(target, t);
    if (layers) gl.texStorage3D(target, levels, format, w, h, layers);
    else gl.texStorage2D(target, levels, format, w, h);
    gl.texParameteri(target, G.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(target, G.TEXTURE_MIN_FILTER, levels > 1 ? (filter === G.LINEAR ? G.LINEAR_MIPMAP_LINEAR : G.NEAREST_MIPMAP_NEAREST) : filter);
    gl.texParameteri(target, G.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(target, G.TEXTURE_WRAP_T, wrap === G.REPEAT ? G.REPEAT : G.CLAMP_TO_EDGE);
    if (layers) gl.texParameteri(target, G.TEXTURE_WRAP_R, wrap);
    return t;
  }
  const holding = (t, target = G.TEXTURE_2D) => {
    gl.activeTexture(G.TEXTURE0 + 31);
    gl.bindTexture(target, t);
  };
  function target(colors, depth = null) {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(G.FRAMEBUFFER, f);
    colors.forEach((t, i) => gl.framebufferTexture2D(G.FRAMEBUFFER, G.COLOR_ATTACHMENT0 + i, G.TEXTURE_2D, t, 0));
    if (depth) gl.framebufferTexture2D(G.FRAMEBUFFER, G.DEPTH_ATTACHMENT, G.TEXTURE_2D, depth, 0);
    gl.drawBuffers(colors.length ? colors.map((_, i) => G.COLOR_ATTACHMENT0 + i) : [G.NONE]);
    return f;
  }
  const nothing = gl.createVertexArray();
  const triangle = () => {
    gl.bindVertexArray(nothing);
    gl.drawArrays(G.TRIANGLES, 0, 3);
  };
  const onto = (f, w, h) => {
    gl.bindFramebuffer(G.FRAMEBUFFER, f);
    gl.viewport(0, 0, w, h);
  };

  let size = null; // everything that depends on the size of the picture
  function resize(w, h) {
    if (size) {
      for (const t of size.textures) gl.deleteTexture(t);
      for (const f of size.frames) gl.deleteFramebuffer(f);
    }
    const s = { w, h, textures: [], frames: [] };
    const T = (...a) => {
      const t = texture(...a);
      s.textures.push(t);
      return t;
    };
    const F = (...a) => {
      const f = target(...a);
      s.frames.push(f);
      return f;
    };
    const N = { filter: G.NEAREST };
    s.depth = T(w, h, G.DEPTH_COMPONENT24, N);
    s.depthCopy = T(w, h, G.DEPTH_COMPONENT24, N);
    s.normals = T(w, h, G.RGBA16F, N);
    s.move = T(w, h, G.RGBA16F, N);
    s.first = F([s.normals, s.move], s.depth);
    s.copyTo = F([], s.depthCopy);
    [s.sw, s.sh] = [Math.max(1, w >> 1), Math.max(1, h >> 1)];
    s.shade = [0, 1].map(() => T(s.sw, s.sh, G.RGBA16F));
    s.shadeTo = s.shade.map((t) => F([t]));
    s.light = T(w, h, G.RGBA16F);
    s.lightTo = F([s.light], s.depth);
    const levels = Math.min(7, 1 + Math.floor(Math.log2(Math.max(w, h))));
    s.behind = T(w, h, G.RGBA16F, { levels });
    s.behindTo = F([s.behind]);
    s.past = [0, 1].map(() => T(w, h, G.RGBA16F));
    s.pastTo = s.past.map((t) => F([t]));
    s.focused = T(w, h, G.RGBA16F);
    s.focusedTo = F([s.focused]);
    s.bloom = [];
    let [bw, bh] = [w >> 1, h >> 1];
    for (let i = 0; i < level.bloom && bw > 3 && bh > 3; i++) {
      const t = T(bw, bh, G.RGBA16F);
      s.bloom.push({ t, to: F([t]), w: bw, h: bh });
      [bw, bh] = [bw >> 1, bh >> 1];
    }
    s.fresh = true;
    size = s;
  }

  // --- things that never change ------------------------------------------------------------------------

  const white = texture(1, 1, G.RGBA8);
  gl.texSubImage2D(G.TEXTURE_2D, 0, 0, 0, 1, 1, G.RGBA, G.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
  const puff = texture(PUFF, PUFF, G.R8, { target: G.TEXTURE_3D, layers: PUFF, wrap: G.REPEAT });
  gl.pixelStorei(G.UNPACK_ALIGNMENT, 1);
  gl.texSubImage3D(G.TEXTURE_3D, 0, 0, 0, 0, PUFF, PUFF, PUFF, G.RED, G.UNSIGNED_BYTE, cloudBlock());
  gl.pixelStorei(G.UNPACK_ALIGNMENT, 4);
  const compare = gl.createSampler();
  for (const [k, v] of [[G.TEXTURE_COMPARE_MODE, G.COMPARE_REF_TO_TEXTURE], [G.TEXTURE_COMPARE_FUNC, G.LEQUAL], [G.TEXTURE_MIN_FILTER, G.LINEAR], [G.TEXTURE_MAG_FILTER, G.LINEAR], [G.TEXTURE_WRAP_S, G.CLAMP_TO_EDGE], [G.TEXTURE_WRAP_T, G.CLAMP_TO_EDGE]]) gl.samplerParameteri(compare, k, v);
  const raw = gl.createSampler();
  for (const [k, v] of [[G.TEXTURE_MIN_FILTER, G.NEAREST], [G.TEXTURE_MAG_FILTER, G.NEAREST], [G.TEXTURE_WRAP_S, G.CLAMP_TO_EDGE], [G.TEXTURE_WRAP_T, G.CLAMP_TO_EDGE]]) gl.samplerParameteri(raw, k, v);

  let shadows = null;
  function makeShadows() {
    if (shadows) {
      gl.deleteTexture(shadows.t);
      shadows.to.forEach((f) => gl.deleteFramebuffer(f));
    }
    const S = level.shadow;
    const t = texture(S, S, G.DEPTH_COMPONENT24, { target: G.TEXTURE_2D_ARRAY, layers: 6, filter: G.NEAREST });
    const to = [0, 1, 2, 3, 4, 5].map((i) => {
      const f = gl.createFramebuffer();
      gl.bindFramebuffer(G.FRAMEBUFFER, f);
      gl.framebufferTextureLayer(G.FRAMEBUFFER, G.DEPTH_ATTACHMENT, t, 0, i);
      gl.drawBuffers([G.NONE]);
      return f;
    });
    shadows = { t, to, size: S };
  }
  makeShadows();
  const meter = [0, 1].map(() => texture(1, 1, G.RGBA16F, { filter: G.NEAREST }));
  const meterTo = meter.map((t) => target([t]));

  // --- surfaces ------------------------------------------------------------------------------------------

  const layers = new Map();
  let sheets = null;
  let ungrown = []; // patterns that have a layer, but nothing on it yet
  let putOff = false; // whether they may stay so for now
  function growOne() {
    const S = level.texture;
    const name = ungrown.pop();
    const p = growPattern(name, S);
    for (const [t, data] of [[sheets.color, p.color], [sheets.detail, p.detail]]) {
      holding(t, G.TEXTURE_2D_ARRAY);
      gl.texSubImage3D(G.TEXTURE_2D_ARRAY, 0, 0, 0, layers.get(name), S, S, 1, G.RGBA, G.UNSIGNED_BYTE, new Uint8Array(data.buffer));
    }
    if (ungrown.length) return;
    for (const t of [sheets.color, sheets.detail]) {
      holding(t, G.TEXTURE_2D_ARRAY);
      gl.generateMipmap(G.TEXTURE_2D_ARRAY);
    }
  }
  function patternLayer(name) {
    if (layers.has(name)) return layers.get(name);
    layers.set(name, layers.size);
    if (sheets && layers.size > sheets.room) {
      gl.deleteTexture(sheets.color);
      gl.deleteTexture(sheets.detail);
      sheets = null;
    }
    const S = level.texture;
    if (!sheets) {
      const room = Math.max(8, Math.ceil(layers.size / 8) * 8);
      const o = { target: G.TEXTURE_2D_ARRAY, layers: room, wrap: G.REPEAT, levels: Math.log2(S) + 1 };
      sheets = { room, color: texture(S, S, G.RGBA8, o), detail: texture(S, S, G.RGBA8, o) };
      if (sharp) {
        for (const t of [sheets.color, sheets.detail]) {
          holding(t, G.TEXTURE_2D_ARRAY);
          gl.texParameterf(G.TEXTURE_2D_ARRAY, sharp.TEXTURE_MAX_ANISOTROPY_EXT, level.tier ? 8 : 4);
        }
      }
      ungrown = [...layers.keys()];
    } else ungrown.push(name);
    if (!putOff) while (ungrown.length) growOne();
    return layers.get(name);
  }
  const looks = new Map();
  function look(name) {
    if (looks.has(name)) return looks.get(name);
    const m = find(name);
    patternLayer(m.pattern);
    const l = { m, base: linear(m.color), tint: linear(m.tint ?? '#ffffff'), glass: m.clear > 0 };
    looks.set(name, l);
    return l;
  }

  // --- meshes and instances --------------------------------------------------------------------------------

  const STRIDE = 32; // numbers for each copy of a mesh
  const instances = gl.createBuffer();
  let packed = new Float32Array(STRIDE * 256);
  function withInstances(vao) {
    gl.bindVertexArray(vao);
    for (let i = 0; i < 8; i++) {
      gl.enableVertexAttribArray(3 + i);
      gl.vertexAttribDivisor(3 + i, 1);
    }
    return vao;
  }
  const pointAt = (first) => {
    gl.bindBuffer(G.ARRAY_BUFFER, instances);
    for (let i = 0; i < 8; i++) gl.vertexAttribPointer(3 + i, 4, G.FLOAT, false, STRIDE * 4, (first * STRIDE + i * 4) * 4);
  };
  function upload({ data, index }, usage = G.STATIC_DRAW) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vertices = gl.createBuffer();
    gl.bindBuffer(G.ARRAY_BUFFER, vertices);
    gl.bufferData(G.ARRAY_BUFFER, data, usage);
    [[3, 0], [3, 12], [2, 24]].forEach(([n, at], i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, n, G.FLOAT, false, 32, at);
    });
    const ib = gl.createBuffer();
    gl.bindBuffer(G.ELEMENT_ARRAY_BUFFER, ib);
    gl.bufferData(G.ELEMENT_ARRAY_BUFFER, index, G.STATIC_DRAW);
    withInstances(vao);
    return { vao, vertices, ib, count: index.length, type: index instanceof Uint32Array ? G.UNSIGNED_INT : G.UNSIGNED_SHORT };
  }
  const meshes = new Map();
  function meshFor(shape, round) {
    const key = `${shapeKey(shape)}/${round ?? 0}`;
    let m = meshes.get(key);
    if (!m) {
      if (meshes.size > 1500) {
        for (const old of meshes.values()) for (const p of old.parts) [gl.deleteVertexArray(p.vao), gl.deleteBuffer(p.vertices), gl.deleteBuffer(p.ib)];
        meshes.clear();
      }
      if (shape.kind === 'model') {
        const found = models.get(shape.file);
        const k = found ? shape.tall / found.height : 1;
        m = { model: found, k, parts: (found?.parts ?? []).map((p) => ({ ...upload(p.mesh), look: p.look, skin: p })) };
        const [low, high] = [[Infinity, Infinity], [-Infinity, -Infinity]];
        for (const { mesh: { data } } of found?.parts ?? []) for (let i = 0; i < data.length; i += 8) for (const a of [0, 1]) [low[a], high[a]] = [Math.min(low[a], data[i + a * 2]), Math.max(high[a], data[i + a * 2])];
        m.span = Math.max(0, high[0] - low[0], high[1] - low[1]) * k;
      } else m = { parts: [upload(makeMesh(shape, { models, round, simple: level.tier === 0 }))] };
      meshes.set(key, m);
    }
    m.used = frame;
    return m;
  }

  /** A figure's own copy of its model, bent into the pose it is in now. */
  const figures = new Map();
  function posedFor(item, shape) {
    const found = models.get(shape.file);
    if (!found?.clips[item.pose.clip]) return null;
    let f = figures.get(item.id);
    if (!f || f.model !== found) {
      f = { model: found, k: shape.tall / found.height, data: found.parts.map((p) => new Float32Array(p.mesh.data.length)) };
      f.parts = found.parts.map((p, i) => ({ ...upload({ data: f.data[i], index: p.mesh.index }, G.DYNAMIC_DRAW), look: p.look, skin: p }));
      figures.set(item.id, f);
    }
    found.pose(item.pose.clip, item.pose.at, f.data);
    f.parts.forEach((p, i) => {
      gl.bindBuffer(G.ARRAY_BUFFER, p.vertices);
      gl.bufferSubData(G.ARRAY_BUFFER, 0, f.data[i]);
    });
    return f;
  }

  const pictures = new Map();
  function picture(image, colour) {
    if (!image) return null;
    const key = image;
    if (pictures.has(key)) return pictures.get(key);
    const levels = Math.floor(Math.log2(Math.max(image.width, image.height))) + 1;
    const t = texture(image.width, image.height, colour ? G.SRGB8_ALPHA8 : G.RGBA8, { levels, wrap: G.REPEAT });
    gl.texSubImage2D(G.TEXTURE_2D, 0, 0, 0, image.width, image.height, G.RGBA, G.UNSIGNED_BYTE, image);
    gl.generateMipmap(G.TEXTURE_2D);
    pictures.set(key, t);
    return t;
  }

  let was = new Map(); // where everything was drawn last frame
  let groups = [];
  let counted = 0;

  function gather(scene, eye) {
    const now = new Map();
    const byKey = new Map();
    const add = (item, id, index) => {
      const l = look(item.material);
      const { shape } = item;
      const kind = shape.kind === 'terrain' || shape.kind === 'ground' ? 1 : shape.kind === 'model' && meshFor(shape).model ? 3 : 0;
      const key = `${shape.kind === 'model' ? `model:${shapeKey(shape)}` : `${shapeKey(shape)}/${item.round ?? 0}`}|${item.material}`;
      let g = byKey.get(key + (item.pose ? `#${item.id}` : ''));
      if (!g && item.pose) {
        const m = posedFor(item, shape);
        if (m) byKey.set(`${key}#${item.id}`, (g = { shape, look: l, kind, mesh: m, list: [] }));
      }
      if (!g) g = byKey.get(key);
      if (!g) byKey.set(key, (g = { shape, look: l, kind, mesh: meshFor(shape, item.round), list: [] }));
      let place = item.position;
      if (shape.kind === 'ground' && item.facing[0] === 0 && item.facing[2] === 0) place = [Math.round(eye[0] / 6) * 6, place[1], Math.round(eye[2] / 6) * 6];
      const k = g.mesh.k ?? 1;
      const m = rows(shape.kind === 'ground' ? place : originOf(item), item.facing, k);
      now.set(id, m);
      const [axis, start] = layOf(shape, l.m.pattern, index);
      const paint = item.color ? [...linear(item.color), 1] : [0, 0, 0, 0];
      g.list.push([...m, ...(shape.kind === 'ground' ? m : was.get(id) ?? m), ...paint, kind === 0 ? axis : 0, start, item.stretch ?? 1, item.spokes ?? 0]);
    };
    const poses = new Map(scene.poses.map((p) => [p.body, p]));
    scene.bodies.forEach((b) => add(poses.has(b.id) ? { ...b, pose: poses.get(b.id) } : b, `b${b.id}`, b.from ?? b.id));
    scene.pieces.forEach((p, i) => add(p, `p${i}`, 100 + i));
    was = now;
    groups = [...byKey.values()];
    let n = 0;
    for (const g of groups) {
      g.first = n;
      n += g.list.length;
    }
    if (n * STRIDE > packed.length) packed = new Float32Array(n * STRIDE * 2);
    for (const g of groups) g.list.forEach((item, i) => packed.set(item, (g.first + i) * STRIDE));
    // One more copy that sits still, for cloth, whose corners are already in place.
    if ((n + 1) * STRIDE > packed.length) packed = Float32Array.from([...packed, ...new Float32Array(STRIDE)]);
    packed.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0.3, 1, 0], n * STRIDE);
    counted = n;
    gl.bindBuffer(G.ARRAY_BUFFER, instances);
    gl.bufferData(G.ARRAY_BUFFER, packed.subarray(0, (n + 1) * STRIDE), G.DYNAMIC_DRAW);
    gatherCloth(scene);
  }
  function rows(o, q, k) {
    const [x, y, z, w] = q;
    const m = [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
    return [m[0] * k, m[1] * k, m[2] * k, o[0], m[3] * k, m[4] * k, m[5] * k, o[1], m[6] * k, m[7] * k, m[8] * k, o[2]];
  }
  const sheetsOfCloth = new Map();
  let cloths = [];
  function gatherCloth(scene) {
    cloths = scene.cloths.map((c) => {
      let s = sheetsOfCloth.get(c.name);
      if (!s) {
        const index = [];
        for (let j = 0; j + 1 < c.ny; j++) {
          for (let i = 0; i + 1 < c.nx; i++) {
            const a = j * c.nx + i;
            index.push(a, a + c.nx, a + 1, a + 1, a + c.nx, a + c.nx + 1);
          }
        }
        const data = new Float32Array(c.nx * c.ny * 8);
        sheetsOfCloth.set(c.name, (s = { data, mesh: upload({ data, index: new Uint16Array(index) }, G.DYNAMIC_DRAW) }));
      }
      const { points: P } = c;
      const at = (i, j) => (Math.min(c.ny - 1, Math.max(0, j)) * c.nx + Math.min(c.nx - 1, Math.max(0, i))) * 3;
      for (let j = 0; j < c.ny; j++) {
        for (let i = 0; i < c.nx; i++) {
          const [l, r, u, d] = [at(i - 1, j), at(i + 1, j), at(i, j - 1), at(i, j + 1)];
          const a = [P[r] - P[l], P[r + 1] - P[l + 1], P[r + 2] - P[l + 2]];
          const b = [P[u] - P[d], P[u + 1] - P[d + 1], P[u + 2] - P[d + 2]];
          const k = at(i, j);
          s.data.set([P[k], P[k + 1], P[k + 2], ...unit(cross(a, b)), (i / (c.nx - 1)) * c.width, (j / (c.ny - 1)) * c.height], (j * c.nx + i) * 8);
        }
      }
      gl.bindBuffer(G.ARRAY_BUFFER, s.mesh.vertices);
      gl.bufferSubData(G.ARRAY_BUFFER, 0, s.data);
      const l = look(c.material);
      return { mesh: s.mesh, look: c.color ? { ...l, base: linear(c.color) } : l };
    });
  }

  const thickness = (s) => Math.min(...['w', 'h', 'd'].map((k) => s[k] ?? Infinity), s.r ? s.r * 2 : Infinity, 1);
  function drawGroup(g, part) {
    gl.bindVertexArray(part.vao);
    pointAt(g.first);
    gl.drawElementsInstanced(G.TRIANGLES, part.count, part.type, 0, g.list.length);
  }
  function setLook(g, part) {
    const { m, base } = g.look;
    if (g.kind === 3) {
      const own = part.look;
      set('uKind', 3);
      set('uBase', own.color);
      set('uBaseRough', own.coat || own.rough);
      set('uTinted', own.tinted ? 1 : 0);
      set('uMetal', own.metal);
      set('uGlow', own.glow);
      set('uPictures', [own.paint, own.bump, own.surface, own.glowing].map((p) => (p ? 1 : 0)));
      bind('uPaintTex', picture(own.paint, true) ?? white);
      bind('uBumpTex', picture(own.bump, false) ?? white);
      bind('uRoughTex', picture(own.surface, false) ?? white);
      bind('uGlowTex', picture(own.glowing, true) ?? white);
      set('uTouch', [0, 0, 0, 0]);
      return;
    }
    for (const n of ['uPaintTex', 'uBumpTex', 'uRoughTex', 'uGlowTex']) bind(n, white);
    set('uKind', g.kind);
    set('uRolling', g.kind === 1 ? 1 : 0);
    set('uBase', base);
    set('uBaseRough', m.rough);
    set('uMetal', m.metal ? 1 : 0);
    set('uGlow', base.map((v) => (v * m.glow) / 1000));
    set('uLayer', patternLayer(m.pattern));
    set('uGrain', m.grain);
    const steep = g.shape?.kind === 'terrain' && ['grass', 'sand', 'snow', 'soil'].includes(m.pattern);
    if (steep) {
      const rock = look('rock');
      set('uSteepLayer', patternLayer('rock'));
      set('uSteepBase', rock.base);
      set('uSteepGrain', rock.m.grain);
    } else set('uSteepLayer', -1);
    set('uLawnAt', lawnAt);
    set('uSelfShade', m.pattern === 'grass' && g.kind === 1 ? lawnReach() : 0);
    set('uTouch', [m.soft, m.pattern === 'weave' ? 0.6 : 0, 0, 0]);
  }
  const surfaces = () => {
    bind('uColorTex', sheets.color, G.TEXTURE_2D_ARRAY);
    bind('uDetailTex', sheets.detail, G.TEXTURE_2D_ARRAY);
  };
  function solids(each, wanted) {
    const mark = unitNext;
    for (const g of groups) {
      for (const part of g.mesh.parts) {
        if (!wanted(g, part)) continue;
        unitNext = mark;
        each?.(g, part);
        drawGroup(g, part);
      }
    }
    if (!wanted({ look: {}, cloth: true, mesh: { parts: [] } }, {})) return;
    gl.disable(G.CULL_FACE);
    for (const c of cloths) {
      const g = { kind: 0, look: c.look, first: counted, list: [0], shape: null };
      unitNext = mark;
      each?.(g, c.mesh);
      drawGroup(g, c.mesh);
    }
    gl.enable(G.CULL_FACE);
  }

  // --- the sky -------------------------------------------------------------------------------------------------

  let sky = null;
  const skyTable = texture(SKY_W, SKY_H, G.RGBA16F);
  let dome = null;
  const ENV_LEVELS = 6;
  const env = texture(256, 128, G.RGBA16F, { levels: ENV_LEVELS + 1, wrap: G.REPEAT });
  const envTo = Array.from({ length: ENV_LEVELS + 1 }, (_, i) => {
    const f = gl.createFramebuffer();
    gl.bindFramebuffer(G.FRAMEBUFFER, f);
    gl.framebufferTexture2D(G.FRAMEBUFFER, G.COLOR_ATTACHMENT0, G.TEXTURE_2D, env, i);
    return f;
  });
  const SOFT = 128;
  const soft = texture(SOFT, SOFT, G.RGBA16F, { wrap: G.REPEAT }); // sky light above, glow of the air below, and shadows of clouds in its fourth number
  const softTo = target([soft]);

  let drift = [0, 0]; // how far the clouds have gone
  let rounds = 0; // how many times it has been painted since it last changed at once
  let slice = 0; // the dome is painted a strip at a time, so that clouds can move on every phone
  let painting = null;
  const STRIPS = 30;
  function updateSky(scene, dt, eye) {
    const { height, bearing } = scene.sun;
    const land = scene.bodies.find((b) => b.shape.kind === 'terrain' || b.shape.kind === 'ground');
    const ground = scene.water && !land ? [0.03, 0.05, 0.06] : land ? (land.color ? linear(land.color) : look(land.material).base) : [0.18, 0.18, 0.17];
    const storm = stormOf(scene);
    const blow = cloudWind(scene.wind);
    drift = drift.map((v, i) => v + blow[i] * dt);
    const same = sky && Math.abs(sky.height - height) < 0.0035 && Math.abs(sky.bearing - bearing) < 0.0035 && Math.abs(sky.haze - scene.haze) < 0.05 && sky.ground.every((v, i) => v === ground[i]);
    if (!same) {
      const made = makeSky({ height, haze: scene.haze, ground });
      const jump = !sky || Math.abs(sky.height - height) > 0.05 || Math.abs(sky.bearing - bearing) > 0.05;
      sky = { ...made, bearing, height, haze: scene.haze, ground, full: mainLight(height, bearing, made.sun) };
      const data = new Float32Array(SKY_W * SKY_H * 4);
      for (let i = 0; i < SKY_W * SKY_H; i++) data.set(made.table.subarray(i * 3, i * 3 + 3), i * 4);
      holding(skyTable);
      gl.texSubImage2D(G.TEXTURE_2D, 0, 0, 0, SKY_W, SKY_H, G.RGBA, G.FLOAT, data);
      if (jump) painting = null;
    }
    // Thick cloud lets little sun through.
    const through = sunThrough(scene.clouds, storm);
    sky.light = { ...sky.full, color: sky.full.color.map((v) => v * through) };
    if (!dome) {
      const [w, h] = level.dome;
      const t = texture(w, h, G.RGBA16F, { levels: 7, wrap: G.REPEAT });
      dome = { t, to: target([t]), w, h };
    }
    gl.disable(G.DEPTH_TEST);
    gl.disable(G.BLEND);
    const now = [scene.clouds, storm, drift[0] + ground0(eye, 0), drift[1] + ground0(eye, 2)];
    const strip = (from, to, all, share = 1) => {
      use('dome');
      onto(dome.to, dome.w, dome.h);
      bind('uPuff', puff, G.TEXTURE_3D);
      skyUniforms();
      set('uSunDir', sky.light.direction);
      set('uSunColor', sky.full.color);
      set('uSkyNow', all);
      set('uRound', rounds % 64);
      if (share < 1) {
        gl.enable(G.BLEND);
        gl.blendColor(0, 0, 0, share);
        gl.blendFunc(G.CONSTANT_ALPHA, G.ONE_MINUS_CONSTANT_ALPHA);
      }
      gl.enable(G.SCISSOR_TEST);
      gl.scissor(0, from, dome.w, to - from);
      triangle();
      gl.disable(G.SCISSOR_TEST);
      gl.disable(G.BLEND);
    };
    const rays = (i) => {
      if (i <= ENV_LEVELS) blurInto(envTo[i], [0, 0, 256 >> i, 128 >> i], dome.t, { rough: i / ENV_LEVELS, finer: -Math.log2(dome.w / 1024) });
      else {
        gl.colorMask(true, true, true, false);
        blurInto(softTo, [0, SOFT / 2, SOFT, SOFT / 2], dome.t, { diffuse: 1, finer: -Math.log2(dome.w / 1024) });
        blurInto(softTo, [0, 0, SOFT, SOFT / 2], dome.t, { rough: 0.35, finer: -Math.log2(dome.w / 1024) });
        gl.colorMask(true, true, true, true);
      }
    };
    const leap = painting && (Math.hypot(now[2] - painting[2], now[3] - painting[3]) > 400 || Math.abs(now[0] - painting[0]) + Math.abs(now[1] - painting[1]) > 0.3);
    if (!painting || leap) {
      rounds = 0;
      strip(0, dome.h, now);
      holding(dome.t);
      gl.generateMipmap(G.TEXTURE_2D);
      for (let i = 0; i <= ENV_LEVELS + 1; i++) rays(i);
      painting = now;
      slice = 0;
      turn = 0;
    } else if (now[0] > 0.01 || !same) {
      // The lower half has no clouds, so it only needs painting when the light changes.
      const [low, tall] = [Math.floor(dome.h * 0.49), dome.h - Math.floor(dome.h * 0.49)];
      if (slice === 0) {
        painting = now;
        rounds++;
      }
      const share = Math.max(0.3, 1 / (rounds + 1));
      if (slice < STRIPS) strip(low + Math.floor((tall * slice) / STRIPS), low + Math.floor((tall * (slice + 1)) / STRIPS), painting, share);
      else if (slice === STRIPS) strip(0, low, painting);
      else if (slice === STRIPS + 1) {
        holding(dome.t);
        gl.generateMipmap(G.TEXTURE_2D);
      } else if (!vista || slice === STRIPS + 3 + ENV_LEVELS) rays(slice - STRIPS - 2);
      slice = (slice + 1) % (STRIPS + 4 + ENV_LEVELS);
    }
  }
  const ground0 = (eye, i) => (vista ? eye[i] : 0); // only far travel moves the camera under the clouds

  /** Where the shadows of the clouds lie, for endless land. */
  let shadeAt = [0, 0, 1, 0];
  function shadeClouds(scene, eye, eyeAt) {
    if (!vista || scene.clouds < 0.02 || scene.sun.height < 0.03) return void (shadeAt = [0, 0, 1, 0]);
    const across = 14000;
    use('cloudShade');
    onto(softTo, SOFT, SOFT);
    bind('uPuff', puff, G.TEXTURE_3D);
    set('uSkyNow', [scene.clouds, stormOf(scene), drift[0] + eyeAt[0], drift[1] + eyeAt[2]]);
    set('uSunDir', sky.light.direction);
    set('uShadeAt', [0, 0, across, 1]);
    gl.colorMask(false, false, false, true);
    triangle();
    gl.colorMask(true, true, true, true);
    shadeAt = [eye[0], eye[2], across, 1];
  }

  function blurInto(to, box, from, { rough = 0, diffuse = 0, finer = 0 }) {
    use('prefilter');
    gl.bindFramebuffer(G.FRAMEBUFFER, to);
    gl.viewport(...box);
    bind('uDome', from);
    set('uRough', rough);
    set('uDiffuse', diffuse);
    set('uFiner', finer);
    triangle();
  }
  let around = null; // the sky with the hills in front, for reflections
  let turn = 0;
  /** Keeps reflections up to date with the hills, a little in every frame. */
  function reflectHills(eye, scene) {
    if (!around) {
      const [w, h] = level.tier ? [512, 256] : [256, 128];
      const t = texture(w, h, G.RGBA16F, { levels: 7, wrap: G.REPEAT });
      around = { t, to: target([t]), w, h, finer: Math.log2(dome.w / w) };
    }
    gl.disable(G.DEPTH_TEST);
    gl.disable(G.CULL_FACE);
    gl.disable(G.BLEND);
    const step = (n) => {
      if (n === 0) {
        use('surround');
        onto(around.to, around.w, around.h);
        bind('uDome', dome.t);
        landUniforms(scene);
        set('uEye', eye);
        set('uSunDir', sky.light.direction);
        set('uSunColor', sky.light.color);
        set('uHaze', 0.00003 * scene.haze + 0.00002);
        triangle();
        holding(around.t);
        gl.generateMipmap(G.TEXTURE_2D);
      } else blurInto(envTo[n - 1], [0, 0, 256 >> (n - 1), 128 >> (n - 1)], around.t, { rough: (n - 1) / ENV_LEVELS, finer: around.finer });
    };
    if (turn === 0) for (let n = 0; n <= ENV_LEVELS + 1; n++) step(n);
    else step(turn % (ENV_LEVELS + 2));
    turn += 1;
  }
  const skyUniforms = () => {
    bind('uSkyTable', skyTable);
    set('uSkySun', [Math.sin(sky.bearing), Math.cos(sky.bearing), 0, 0]);
  };

  // --- particles -------------------------------------------------------------------------------------------------

  const puffs = [];
  const PUFF_MOST = 1500;
  const puffData = new Float32Array(PUFF_MOST * 12);
  const puffBuffer = gl.createBuffer();
  const puffVao = gl.createVertexArray();
  gl.bindVertexArray(puffVao);
  gl.bindBuffer(G.ARRAY_BUFFER, puffBuffer);
  gl.bufferData(G.ARRAY_BUFFER, puffData.byteLength, G.DYNAMIC_DRAW);
  for (let i = 0; i < 3; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, G.FLOAT, false, 48, i * 16);
    gl.vertexAttribDivisor(i, 1);
  }
  const owed = new Map();
  const r = () => Math.random() - 0.5;
  function emit(p) {
    if (puffs.length < PUFF_MOST) puffs.push({ age: 0, turn: Math.random() * 6.3, roll: r(), drag: 1, rise: 0, fall: 0, grow: 0, bright: 1, ...p });
  }
  /** Adds dust or sparks where things hit each other. */
  function strike(where, materialA, materialB, speed) {
    const at = sub(where, ground);
    const [a, b] = [find(materialA), find(materialB)];
    const loose = [a, b].find((m) => ['sand', 'soil', 'snow', 'gravel', 'grass'].includes(m.pattern));
    if (loose && speed > 1) {
      const c = linear(loose.color).map((v) => Math.min(1, v * 1.5));
      for (let i = 0; i < Math.min(14, speed * 2.2); i++) emit({ kind: 0, at: at.map((v) => v + r() * 0.1), v: [r() * speed * 0.5, Math.random() * speed * 0.22 + 0.2, r() * speed * 0.5], life: 0.7 + Math.random() * 0.8, size: 0.06 + speed * 0.012, grow: 0.5, hue: [...c, 0.32], drag: 3, fall: 0.6 });
    } else if (a.metal && b.metal && speed > 2.5) {
      for (let i = 0; i < Math.min(24, speed * 3); i++) emit({ kind: 2, at, v: [r() * speed, Math.random() * speed * 0.7, r() * speed], life: 0.25 + Math.random() * 0.4, size: 0.009, hue: [1, 0.55, 0.2, 1], bright: 60, fall: 9.8, drag: 0.4 });
    }
  }
  let wetness = -1;
  let lying = -1; // snow
  let shownAt = 0; // the game's own clock in the last picture
  const RAIN_MOST = [2600, 5200, 9000];
  function drawRain(scene, view, eye, S, sheltered, s) {
    use('rain');
    const white = scene.snow > scene.rain;
    set('uView', view);
    set('uEye', eye);
    set('uFall', [scene.wind[0] * 0.8, white ? -1.3 : -8.6, scene.wind[2] * 0.8]);
    set('uRain', [Math.max(scene.rain, scene.snow), white ? 1 : 0, scene.time % 4096, RAIN_MOST[level.tier]]);
    set('uScreen', [s.w, s.h]);
    set('uSkyHidden', sheltered);
    set('uShadowView', S.flatMap((m) => [...m]));
    set('uFlash', flash);
    bind('uShadow', shadows.t, G.TEXTURE_2D_ARRAY, compare);
    bind('uDiffuseSky', soft);
    bind('uDepth', s.depthCopy);
    gl.disable(G.CULL_FACE);
    gl.disable(G.DEPTH_TEST);
    gl.enable(G.BLEND);
    gl.blendFunc(G.ONE, G.ONE_MINUS_SRC_ALPHA);
    gl.bindVertexArray(emptyVao);
    gl.drawArraysInstanced(G.TRIANGLE_STRIP, 0, 4, RAIN_MOST[level.tier]);
  }

  // Lightning: a jagged line, a flash that flickers two or three times, and light on everything.
  let bolt = null;
  let flash = [0, 0, 0, 0];
  const emptyVao = gl.createVertexArray();
  const boltVao = gl.createVertexArray();
  const boltBuffer = gl.createBuffer();
  gl.bindVertexArray(boltVao);
  gl.bindBuffer(G.ARRAY_BUFFER, boltBuffer);
  for (let i = 0; i < 2; i++) {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, 4, G.FLOAT, false, 32, i * 16);
    gl.vertexAttribDivisor(i, 1);
  }
  gl.bindVertexArray(null);
  function strikeDown(e) {
    const at = sub(e.at, ground);
    const lines = [];
    const jag = (a, b, bright, wild, depth) => {
      if (depth === 0) return void lines.push(...a, bright, ...b, bright);
      const m = a.map((v, i) => (v + b[i]) / 2 + r() * wild * (i === 1 ? 0.35 : 1));
      jag(a, m, bright, wild * 0.52, depth - 1);
      jag(m, b, bright, wild * 0.52, depth - 1);
      if (depth > 3 && Math.random() < 0.55) {
        const way = m.map((v, i) => v + (b[i] - a[i]) * some(0.3, 0.7) + r() * wild * 1.6);
        jag(m, way, bright * 0.32, wild * 0.4, depth - 2);
      }
    };
    const top = [at[0] + r() * 700, at[1] + 1100, at[2] + r() * 700];
    jag(top, at, 1, 420, 7);
    gl.bindBuffer(G.ARRAY_BUFFER, boltBuffer);
    gl.bufferData(G.ARRAY_BUFFER, new Float32Array(lines), G.DYNAMIC_DRAW);
    bolt = { at, count: lines.length / 8, age: 0, blinks: [0, some(0.07, 0.12), some(0.18, 0.3)] };
  }
  function strikeLight(dt) {
    if (!bolt) return;
    bolt.age += dt;
    if (bolt.age > 0.75) {
      bolt = null;
      flash = [0, 0, 0, 0];
      return;
    }
    const k = bolt.blinks.reduce((s, b, i) => s + (bolt.age >= b ? Math.exp(-(bolt.age - b) * 17) * [1, 0.6, 0.85][i] : 0), 0);
    const [x, , z] = before ? sub(bolt.at, before.eye) : bolt.at;
    const near = 26 / (1 + Math.hypot(x, z) / 700);
    flash = [0.72 * k * near, 0.82 * k * near, 1.0 * k * near, Math.atan2(x, -z)];
  }
  function drawBolt(view, eye, s) {
    use('bolt');
    set('uView', view);
    set('uEye', eye);
    set('uScreen', [s.w, s.h]);
    set('uFlash', flash);
    bind('uDepth', s.depthCopy);
    gl.disable(G.CULL_FACE);
    gl.disable(G.DEPTH_TEST);
    gl.enable(G.BLEND);
    gl.blendFunc(G.ONE, G.ONE);
    gl.bindVertexArray(boltVao);
    gl.drawArraysInstanced(G.TRIANGLE_STRIP, 0, 4, bolt.count);
  }

  const flashes = []; // light from explosions, which is gone in a moment
  const some = (from, to) => from + (to - from) * Math.random();
  /** Dust and chips from a thing that breaks, or the fire and smoke of an explosion. */
  function burst(e) {
    const at = sub(e.at, ground);
    const away = () => {
      const [y, a] = [some(-1, 1), some(0, 2 * Math.PI)];
      const f = Math.sqrt(1 - y * y);
      return [f * Math.cos(a), y, f * Math.sin(a)];
    };
    if (e.do === 'blast') {
      const k = Math.min(6, Math.cbrt(e.energy / 6e5));
      flashes.push({ at: [at[0], at[1] + 0.4 * k, at[2]], power: 4e6 * k * k, age: 0, long: 0.16 + 0.12 * k });
      for (let i = 0; i < 70; i++) {
        const d = away();
        const v = some(2, 11) * k;
        emit({ kind: 1, at: at.map((x, n) => x + d[n] * 0.3 * k), v: [d[0] * v, Math.abs(d[1]) * v * 0.9 + k, d[2] * v], life: some(0.25, 0.8) * (0.6 + 0.4 * k), size: some(0.35, 0.8) * k, grow: 0.9 * k, hue: [1, 1, 1, 1], bright: 26, rise: 2, drag: 4.5 });
      }
      for (let i = 0; i < 60; i++) {
        const d = away();
        const v = some(1, 7) * k;
        const c = some(0.05, 0.16);
        emit({ kind: 0, at: at.map((x, n) => x + d[n] * 0.4 * k), v: [d[0] * v, Math.abs(d[1]) * v * 0.8 + 0.8 * k, d[2] * v], life: some(2.2, 5.5), size: some(0.3, 0.7) * k, grow: 0.55 * k, hue: [c, c * 0.95, c * 0.9, 0.55], rise: 0.7, drag: 2.2 });
      }
      for (let i = 0; i < 90; i++) {
        const d = away();
        const v = some(6, 26) * Math.sqrt(k);
        emit({ kind: 2, at, v: [d[0] * v, Math.abs(d[1]) * v, d[2] * v], life: some(0.4, 1.3), size: 0.012 + 0.006 * k, hue: [1, 0.55, 0.2, 1], bright: 90, fall: 9.8, drag: 0.7 });
      }
      return;
    }
    const m = find(e.material);
    const c = linear(e.color ?? m.color).map((v) => Math.min(0.9, v * 1.25 + 0.03));
    const across = Math.min(1.6, 0.5 * Math.sqrt(e.area) + e.size * 0.5);
    const speed = Math.min(6, 0.6 + 0.35 * Math.sqrt(e.energy / 100));
    const glass = m.clear > 0.3;
    const dusty = glass ? 0.05 : m.pattern === 'wood' ? 0.25 : m.metal ? 0 : 1;
    const spot = () => at.map((v) => v + r() * across);
    for (let i = 0; i < Math.min(60, (10 + 26 * e.area) * dusty); i++) emit({ kind: 0, at: spot(), v: [r() * speed, some(-0.1, 0.5) * speed, r() * speed], life: some(0.9, 3), size: some(0.08, 0.2) * (1 + across), grow: 0.35, hue: [...c, 0.4], drag: 2.4, fall: 0.25 });
    for (let i = 0; i < Math.min(80, 14 + 5 * e.count); i++) emit({ kind: glass ? 2 : 0, at: spot(), v: [r() * speed * 2, some(0, 1.2) * speed, r() * speed * 2], life: some(0.5, 1.1), size: some(0.006, 0.016), hue: glass ? [0.8, 0.95, 1, 1] : [...c, 1], bright: 1.6, fall: 9.8, drag: 0.5 });
  }
  function moveParticles(scene, dt) {
    for (const f of flashes) f.age += dt;
    while (flashes.length && flashes[0].age > flashes[0].long) flashes.shift();
    const steady = (key, rate, make) => {
      const n = (owed.get(key) ?? 0) + rate * dt;
      owed.set(key, n % 1);
      for (let i = 0; i < Math.floor(n); i++) make();
    };
    scene.smoke.forEach((s, i) => steady(`s${i}`, Math.min(60, 14 * s.amount), () => emit({ kind: 0, at: s.at.map((v) => v + r() * 0.1), v: [r() * 0.3, 0.7 + Math.random() * 0.4, r() * 0.3], life: 3 + Math.random() * 2, size: 0.14 + 0.06 * s.amount, grow: 0.42, hue: [0.3, 0.3, 0.31, 0.28], rise: 0.5, drag: 0.5 })));
    scene.fire.forEach((f, i) => {
      steady(`f${i}`, 42, () => emit({ kind: 1, at: [f.at[0] + r() * f.size * 0.5, f.at[1] + Math.random() * f.size * 0.1, f.at[2] + r() * f.size * 0.5], v: [r() * 0.2, 1.1 + Math.random() * 0.9 * Math.sqrt(f.size), r() * 0.2], life: 0.45 + Math.random() * 0.45 * Math.sqrt(f.size), size: f.size * (0.28 + Math.random() * 0.2), grow: -0.1, hue: [1, 1, 1, 1], bright: 9, rise: 1.5 }));
      steady(`g${i}`, 7, () => emit({ kind: 0, at: [f.at[0], f.at[1] + f.size * 0.9, f.at[2]], v: [r() * 0.2, 1.1, r() * 0.2], life: 3.5, size: f.size * 0.3, grow: 0.4, hue: [0.12, 0.12, 0.12, 0.2], rise: 0.5, drag: 0.4 }));
    });
    scene.sparks.forEach((s, i) => steady(`k${i}`, Math.min(300, 60 * s.amount), () => emit({ kind: 2, at: s.at, v: [r() * 5, Math.random() * 4, r() * 5], life: 0.3 + Math.random() * 0.6, size: 0.008, hue: [1, 0.6, 0.25, 1], bright: 60, fall: 9.8, drag: 0.3 })));
    scene.spray.forEach((s, i) => steady(`w${i}`, Math.min(90, 46 * s.amount), () => emit({ kind: 0, at: s.at.map((v) => v + r() * 0.16), v: [r() * 1.4, some(0.3, 1.5) * Math.sqrt(s.amount), r() * 1.4], life: some(0.5, 1.3), size: some(0.05, 0.13), grow: 0.75, hue: [0.62, 0.66, 0.7, 0.16], drag: 1.6, fall: 0.8 })));
    let n = 0;
    for (const p of puffs) {
      p.age += dt / p.life;
      if (p.age >= 1) continue;
      const k = Math.exp(-p.drag * dt);
      for (let a = 0; a < 3; a++) p.v[a] = scene.wind[a] * (p.kind === 0 ? 0.6 : 0.1) + (p.v[a] - scene.wind[a] * (p.kind === 0 ? 0.6 : 0.1)) * k;
      p.v[1] += (p.rise - p.fall) * dt;
      p.at = p.at.map((v, a) => v + p.v[a] * dt);
      p.size = Math.max(0.002, p.size + p.grow * dt);
      p.turn += p.roll * dt;
      puffs[n++] = p;
    }
    puffs.length = n;
  }

  // --- one frame -----------------------------------------------------------------------------------------------------

  let frame = 0;
  let before = null;
  let landTexture = null;
  let timeBefore = 0;

  /** Where to put a sun shadow map so that it covers a ball around a point, without shimmering. */
  let deep = DEEP;
  function sunMatrix(centre, across, dir) {
    const v = lookAt([0, 0, 0], dir.map((x) => -x));
    const texel = across / shadows.size;
    const c = [0, 1, 2].map((i) => v[i] * centre[0] + v[4 + i] * centre[1] + v[8 + i] * centre[2]);
    const x = Math.round(c[0] / texel) * texel;
    const y = Math.round(c[1] / texel) * texel;
    v[12] = -x;
    v[13] = -y;
    v[14] = -c[2];
    return times(flat(across, -deep / 2, deep / 2), v);
  }

  /** Everything measured from another place, so that numbers stay small far from the start. */
  function shifted(scene, by) {
    const at = (v) => [v[0] - by[0], v[1] - by[1], v[2] - by[2]];
    const all = (list) => list.map((x) => ({ ...x, at: at(x.at) }));
    const put = (list) => list.map((x) => ({ ...x, position: at(x.position) }));
    return {
      ...scene,
      bodies: put(scene.bodies), pieces: put(scene.pieces), lamps: all(scene.lamps), fire: all(scene.fire), smoke: all(scene.smoke), sparks: all(scene.sparks), spray: all(scene.spray),
      cloths: scene.cloths.map((c) => ({ ...c, points: c.points.map((v, i) => v - by[i % 3]) })),
      water: scene.water && { ...scene.water, level: scene.water.level - by[1], waves: scene.water.waves.map((q) => ({ ...q, shift: q.shift + q.kx * by[0] + q.kz * by[2] })) },
    };
  }
  /** Gets endless land ready, and moves everything so that its base is the middle of the world. */
  let landBody = null;
  let grove = null; // what is scattered over the land
  let ground = [0, 0, 0]; // where the drawing's own zero is
  /** Finds the endless land of a scene, and gets it and what grows there ready to be drawn. */
  function groundFor(scene) {
    landBody = scene.bodies.find((b) => b.shape.kind === 'landscape') ?? null;
    if (vista && vista.shape !== landBody?.shape) {
      vista.remove();
      grove?.remove();
      vista = grove = null;
    }
    if (!landBody) return;
    vista ??= createVista(gl, kit, landBody.shape, level.vista, surveyOf);
    if (scene.scatter.length) grove ??= createScatter(gl, kit, landBody.shape, { tier: level.tier, linear });
  }
  function settle(scene, eye, aim) {
    groundFor(scene);
    if (!landBody) {
      deep = DEEP;
      if (ground.some((v) => v)) rebased([-ground[0], -ground[1], -ground[2]]);
      ground = [0, 0, 0];
      return [scene, eye, aim];
    }
    deep = DEEP_LAND;
    const { position: p } = landBody;
    vista.rebase([eye[0] - p[0], 0, eye[2] - p[2]]);
    const next = [vista.base[0] + p[0], p[1], vista.base[1] + p[2]];
    if (next.some((v, i) => v !== ground[i])) {
      rebased([next[0] - ground[0], next[1] - ground[1], next[2] - ground[2]]);
      ground = next;
    }
    const near = shifted({ ...scene, bodies: scene.bodies.filter((b) => b !== landBody) }, ground);
    return [near, sub(eye, ground), sub(aim, ground)];
  }
  /** Moves what is remembered from the last frame to the new base. */
  function rebased(by) {
    const move = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, ...by, 1];
    if (before) before = { ...before, eye: sub(before.eye, by), steady: times(before.steady, move), view: times(before.view, move), S: before.S.map((m) => times(m, move)) };
    for (const m of was.values()) [m[3], m[7], m[11]] = [m[3] - by[0], m[7] - by[1], m[11] - by[2]];
    for (const p of [...puffs, ...flashes, ...(bolt ? [bolt] : [])]) p.at = sub(p.at, by);
  }
  const kit = { define: (name, sources) => extra.set(name, sources), ready, use, set, bind, texture, triangle, target, holding, mark: (n) => (n === undefined ? unitNext : (unitNext = n)) };

  let shown = null; // the land in the last picture, or 'none'
  let gathered = false;
  /**
   * Starts getting ready everything that a scene is drawn with, side by side, and says whether render() can draw it now
   * without holding up the page. Ask again a moment later when it can't.
   */
  function prepare(scene) {
    if (gl.isContextLost()) return true;
    groundFor(scene);
    if (shown === (vista ?? 'none')) return true;
    const lawn = grassPatch(scene);
    const need = [
      ...(vista ? [...vista.programs, ...(grove?.programs(scene.scatter) ?? []), 'land', 'landPrepass', 'surround', 'cloudShade'] : []),
      ...(scene.water ? ['water'] : []), ...(lawn ? ['grass', 'grassPrepass'] : []), ...(scene.bodies.some((b) => b.material && find(b.material).clear > 0) ? ['glass'] : []),
      'forward', 'prepass', 'shadow', 'dome', 'prefilter', 'sky', 'shade', 'shadeBlur', 'smooth', 'bloomDown', 'meter', 'bloomUp', ...(level.focus ? ['focus'] : []), 'develop',
    ];
    const waiting = need.filter((name) => !done(name));
    for (const name of ['puffs', 'rain', 'bolt', 'glass', 'water']) begin(name); // these may turn up at any moment
    // Meshes, and the patterns of every surface, one each time so that the page stays alive.
    if (shown === null && !gathered) {
      gathered = putOff = true;
      gather({ ...scene, bodies: scene.bodies.filter((b) => b !== landBody) }, [0, 0, 0]);
      was = new Map();
      if (landBody) for (const name of landLooks()) if (name) look(name);
      if (grove) patternLayer('rock');
      if (scene.water) patternLayer('snow');
      putOff = false;
    }
    if (ungrown.length) {
      growOne();
      return false;
    }
    return waiting.length === 0;
  }

  function render(whole, { eye: eyeAt, target: aimAt }, seconds = 1 / 60) {
    if (gl.isContextLost()) return;
    while (ungrown.length) growOne();
    const [scene, eye, aim] = settle(whole, eyeAt, aimAt);
    shown = vista ?? 'none';
    const [cw, ch] = [canvas.width, canvas.height];
    const w = Math.max(16, Math.round(cw * scale));
    const h = Math.max(16, Math.round(ch * scale));
    if (!size || size.w !== w || size.h !== h) resize(w, h);
    frame++;
    const dt = Math.min(0.1, seconds);
    updateSky(scene, dt, eyeAt);
    shadeClouds(scene, eye, eyeAt);
    // Things take a while to get wet, and longer to dry.
    if (scene.time < shownAt - 0.5) wetness = lying = -1; // the game has started again, so the ground is as this one says
    shownAt = scene.time;
    const soaked = Math.min(1, scene.rain * 1.6);
    wetness = wetness < 0 ? soaked : wetness + (soaked - wetness) * (1 - Math.exp(-dt / (soaked > wetness ? 5 : 22)));
    lying = lying < 0 ? scene.snow : lying + (scene.snow - lying) * (1 - Math.exp(-dt / 12));
    strikeLight(dt);
    gather(scene, eye);
    moveParticles(scene, dt);
    const s = size;
    const past = !s.fresh && before !== null && Math.hypot(...sub(before.eye, eye)) < 6;

    // Camera.
    const long = lensFor(scene, w / h);
    const lens = lensMatrix(long, w / h);
    const k = (frame % 16) + 1;
    const jitter = [((halton(k, 2) - 0.5) * 2) / w, ((halton(k, 3) - 0.5) * 2) / h];
    const shaken = lens.slice();
    shaken[8] = -jitter[0];
    shaken[9] = -jitter[1];
    const looking = lookAt(eye, aim, scene.bank);
    const view = times(shaken, looking);
    const steady = times(lens, looking);
    const back = inverse(view);
    const older = past ? before.steady : steady;
    const { light } = sky;
    if (vista) {
      vista.update(eye, light.direction);
      vista.select(eye, sidesOf(steady));
      reflectHills(eye, scene);
      grove?.update(scene.scatter, eye, vista.base, sidesOf(steady), landBody.extra.snowline, scene.water ? scene.water.level : -1e6, vista.shareSurveys);
    }

    // Lights: the brightest and nearest first.
    const lamps = [...scene.lamps.map((l) => ({ ...l, d: Math.hypot(...sub(l.at, eye)) })), ...scene.fire.map((f, i) => ({ at: [f.at[0], f.at[1] + f.size * 0.6, f.at[2]], power: 2600 * f.size * f.size * (0.85 + 0.3 * Math.sin(scene.time * 13 + i * 7) * Math.sin(scene.time * 23.7 + i)), warmth: 1900, d: Math.hypot(...sub(f.at, eye)) })), ...flashes.map((f) => ({ at: f.at, power: f.power * (1 - f.age / f.long) ** 2, warmth: 3200, d: Math.hypot(...sub(f.at, eye)) }))]
      .sort((a, b) => b.power / (4 + b.d * b.d) - a.power / (4 + a.d * a.d)).slice(0, 12);
    const spotAt = lamps.findIndex((l) => l.direction);

    // --- shadows
    gl.enable(G.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(G.BLEND);
    gl.enable(G.CULL_FACE);
    gl.depthFunc(G.LEQUAL);
    const f = unit(sub(aim, eye));
    const reach = vista ? [12, 60, 360] : [9, 34, 140];
    const ahead = Math.hypot(f[0], f[2]) || 1;
    lawnAt = [eye[0] + (f[0] / ahead) * lawnReach() * 0.72, eye[2] + (f[2] / ahead) * lawnReach() * 0.72];
    const S = [];
    use('shadow');
    gl.enable(G.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.5, 2);
    gl.disable(G.CULL_FACE);
    const isGlass = (g, part) => (g.kind === 3 ? part.look.clear > 0.01 : g.look.glass);
    const cast = (g, part) => !isGlass(g, part) && g.shape?.kind !== 'ground';
    // Only something as big as a car keeps the weather off the ground: rain and snow drift in under a ball.
    const broad = ({ shape, mesh }) => (mesh.span ?? (shape?.r ? shape.r * 2 : shape?.w ? Math.max(shape.w, shape.d) : Infinity)) > 2.4;
    const fill = (i, m) => {
      S[i] = m;
      onto(shadows.to[i], shadows.size, shadows.size);
      gl.clear(G.DEPTH_BUFFER_BIT);
      set('uView', m);
      // Something close by never needs the shadow map meant for far away.
      solids(null, i === 4 ? (g, part) => cast(g, part) && broad(g) : vista && i === 2 ? (g, part) => cast(g, part) && !(g.kind === 3 && g.list.every((q) => Math.hypot(q[3] - eye[0], q[7] - eye[1], q[11] - eye[2]) < 22)) : cast);
      if (grove && i < 3) {
        const sway = () => {
          set('uView', m);
          standing(scene, eye);
          set('uFacing', light.direction);
        };
        grove.draw('plantShadow', 'farShadow', sway, { rough: true, within: reach[i], pictures: i === 2 });
        use('shadow');
        gl.disable(G.CULL_FACE);
      }
    };
    for (let i = 0; i < 3; i++) {
      // Far shadow maps change slowly, so on phones they take turns.
      if (level.tier === 0 && i > 0 && before && before.S && (frame + i) % 2 && past) S[i] = before.S[i];
      else fill(i, sunMatrix(eye.map((v, a) => v + f[a] * reach[i] * 0.42), reach[i], light.direction));
    }
    if (spotAt >= 0) {
      const l = lamps[spotAt];
      const t = 1 / Math.tan(Math.min(1.45, l.spread * 0.5 + 0.05));
      fill(3, times([t, 0, 0, 0, 0, t, 0, 0, 0, 0, -1.002, -1, 0, 0, -0.1002, 0], lookAt(l.at, l.at.map((v, a) => v + unit(l.direction)[a]))));
    } else S[3] = S[2];
    const roofs = groups.some((g) => g.kind !== 1 && broad(g) && g.mesh.parts.some((p) => cast(g, p)));
    // Glass lets the light of the sky in, but keeps the rain and the snow out.
    const panes = scene.rain + scene.snow + wetness + lying > 0.002 && groups.some((g) => broad(g) && g.mesh.parts.some((p) => isGlass(g, p)));
    const sheltered = panes ? 2 : roofs ? 1 : 0;
    if (roofs || panes) fill(4, sunMatrix(eye.map((v, a) => v + f[a] * 12), 48, [0.0001, 1, 0]));
    else S[4] = S[2];
    if (panes) {
      onto(shadows.to[5], shadows.size, shadows.size);
      gl.clear(G.DEPTH_BUFFER_BIT);
      set('uView', S[4]);
      solids(null, (g, part) => broad(g) && isGlass(g, part));
    }
    gl.disable(G.POLYGON_OFFSET_FILL);
    gl.enable(G.CULL_FACE);

    // --- depth, direction and movement
    const shared = () => {
      set('uView', view);
      set('uViewBefore', older);
      set('uEye', eye);
      set('uEyeBefore', past ? before.eye : eye);
      set('uTime', scene.time);
      set('uTimeBefore', past ? timeBefore : scene.time);
      set('uJitter', [jitter[0], jitter[1], 0, 0]);
    };
    onto(s.first, w, h);
    gl.clearBufferfv(G.COLOR, 0, [0, 1, 0, 1]);
    gl.clearBufferfv(G.COLOR, 1, [0, 0, 0, 0]);
    gl.clearBufferfv(G.DEPTH, 0, [1]);
    const opaque = (g, part) => !isGlass(g, part);
    if (groups.length || cloths.length) {
      use('prepass');
      shared();
      surfaces();
      solids(setLook, opaque);
    }
    if (vista) {
      use('landPrepass');
      shared();
      landUniforms(scene);
      vista.draw();
      grove?.draw('plantPrepass', 'farPrepass', () => {
        shared();
        standing(scene, eye);
        surfaces();
        set('uStoneLayer', patternLayer('rock'));
        set('uFrame', frame % 64);
        set('uFacing', [0, 0, 0]);
      });
    }
    let lawn = grassPatch(scene);
    if (lawn && ![ready('grass'), ready('grassPrepass')].every(Boolean)) lawn = null;
    if (lawn) {
      gl.disable(G.CULL_FACE);
      use('grassPrepass');
      shared();
      grassUniforms(lawn, scene);
      drawGrass();
    }
    gl.bindFramebuffer(G.READ_FRAMEBUFFER, s.first);
    gl.bindFramebuffer(G.DRAW_FRAMEBUFFER, s.copyTo);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, G.DEPTH_BUFFER_BIT, G.NEAREST);

    // --- gaps
    gl.disable(G.DEPTH_TEST);
    gl.disable(G.CULL_FACE);
    use('shade');
    onto(s.shadeTo[0], s.sw, s.sh);
    bind('uDepth', s.depthCopy);
    bind('uNormals', s.normals);
    set('uViewBack', back);
    set('uLook', looking);
    set('uEye', eye);
    set('uTexel', [1 / s.sw, 1 / s.sh]);
    set('uFrame', frame % 64);
    set('uZoom', lens[5] * 0.5);
    set('uSteps', level.shade);
    triangle();
    use('shadeBlur');
    onto(s.shadeTo[1], s.sw, s.sh);
    bind('uFrom', s.shade[0]);
    set('uTexel', [1 / s.sw, 1 / s.sh]);
    triangle();

    // --- light
    const fogThick = scene.fog === null ? 0 : 3 / Math.max(1, scene.fog);
    const airy = [0.000035 * (scene.haze + 30 * scene.rain + 45 * scene.snow), 1 / 900, fogThick, level.shafts && scene.sun.height > -0.02 ? 1 : 0];
    const lit = () => {
      shared();
      skyUniforms();
      set('uViewBack', back);
      set('uEyeAt', eye);
      set('uSunDir', light.direction);
      set('uSunColor', light.color);
      bind('uShadowRaw', shadows.t, G.TEXTURE_2D_ARRAY, raw);
      bind('uShadow', shadows.t, G.TEXTURE_2D_ARRAY, compare);
      set('uShadowView', S.flatMap((m) => [...m]));
      set('uShadowSize', [...reach, deep]);
      set('uShadowTexel', 1 / shadows.size);
      set('uFrame', frame % 64);
      bind('uEnv', env);
      bind('uDiffuseSky', soft);
      set('uEnvLevels', ENV_LEVELS);
      bind('uShade', s.shade[1]);
      bind('uDepth', s.depthCopy);
      bind('uNormals', s.normals);
      bind('uBefore', s.past[frame % 2]);
      set('uHasBefore', past ? 1 : 0);
      set('uSkyHidden', sheltered);
      set('uScreen', [w, h]);
      set('uAir', airy);
      set('uWeather', [wetness, scene.rain, lying, scene.time % 1000]);
      set('uFlash', flash);
      set('uShadeAt', shadeAt);
      set('uWaterLevel', scene.water ? scene.water.level : -1e6);
      set('uLamps', lamps.length);
      set('uLampShadow', spotAt);
      if (lamps.length) {
        const pad = (list) => [...list, ...Array(48 - list.length).fill(0)];
        set('uLampAt', pad(lamps.flatMap((l) => [...l.at, l.direction ? Math.cos(l.spread * 0.5) : -2])));
        set('uLampDir', pad(lamps.flatMap((l) => [...(l.direction ? unit(l.direction) : [0, -1, 0]), 0])));
        set('uLampColor', pad(lamps.flatMap((l) => {
          // Lumens spread over the angle the lamp shines into, then to kilolux at one metre.
          const spread = l.direction ? 2 * Math.PI * (1 - Math.cos(l.spread * 0.5)) : 4 * Math.PI;
          const strength = Math.max(0, l.power) / spread / 1000;
          return [...warmth(l.warmth).map((v) => v * strength), Math.max(4, Math.sqrt(strength / 0.00002))];
        })));
      }
      surfaces();
      if (vista) vista.share();
    };
    onto(s.lightTo, w, h);
    use('sky');
    skyUniforms();
    bind('uDome', dome.t);
    set('uViewBack', back);
    set('uEye', eye);
    set('uSunDir', light.direction);
    set('uSunColor', light.color);
    set('uAir', airy);
    set('uMoon', light.moon ? 1 : 0);
    set('uTime', scene.time);
    set('uFlash', flash);
    triangle();
    gl.enable(G.DEPTH_TEST);
    gl.enable(G.CULL_FACE);
    gl.depthMask(false);
    if (groups.length || cloths.length) {
      use('forward');
      lit();
      solids(setLook, opaque);
    }
    if (vista) {
      use('land');
      lit();
      landUniforms(scene);
      vista.draw();
      grove?.draw('plant', 'far', () => {
        lit();
        standing(scene, eye);
        set('uStoneLayer', patternLayer('rock'));
        set('uFacing', [0, 0, 0]);
      });
    }
    if (lawn) {
      gl.disable(G.CULL_FACE);
      use('grass');
      lit();
      grassUniforms(lawn, scene);
      set('uTouch', [0, 0, 0.8, 0]);
      drawGrass();
      gl.enable(G.CULL_FACE);
    }
    const glassy = groups.some((g) => g.mesh.parts.some((p) => isGlass(g, p))) && ready('glass');
    if (glassy || scene.water) {
      gl.bindFramebuffer(G.READ_FRAMEBUFFER, s.lightTo);
      gl.bindFramebuffer(G.DRAW_FRAMEBUFFER, s.behindTo);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, G.COLOR_BUFFER_BIT, G.NEAREST);
      if (glassy) {
        holding(s.behind);
        gl.generateMipmap(G.TEXTURE_2D);
      }
      onto(s.lightTo, w, h);
    }
    gl.enable(G.BLEND);
    gl.blendFunc(G.ONE, G.ZERO);
    if (scene.water && ready('water')) drawWater(scene, lit, s);
    if (glassy) {
      gl.depthMask(true);
      use('glass');
      lit();
      bind('uBehind', s.behind);
      solids((g, part) => {
        setLook(g, part);
        const pane = g.kind === 3 ? part.look : null;
        set('uClearTint', pane ? pane.color : g.look.tint);
        set('uClear', pane ? [1.5, pane.clear, 1, 0] : [g.look.m.ior, g.look.m.clear, thickness(g.shape), g.shape.kind === 'sphere' ? g.shape.r : 0]);
        set('uPane', pane ? 1 : 0);
      }, (g, part) => !g.cloth && isGlass(g, part));
      gl.depthMask(false);
    }
    if (puffs.length && ready('puffs')) drawPuffs(scene, lit, eye, looking);
    if (bolt && flash[0] + flash[1] > 0 && ready('bolt')) drawBolt(view, eye, s);
    if ((scene.rain > 0.01 || scene.snow > 0.01) && ready('rain')) drawRain(scene, view, eye, S, sheltered, s);
    gl.disable(G.BLEND);
    gl.disable(G.DEPTH_TEST);
    gl.disable(G.CULL_FACE);
    gl.depthMask(true);

    // --- smoothing, bloom, focus and film
    const ago = frame % 2;
    use('smooth');
    onto(s.pastTo[1 - ago], w, h);
    bind('uNow', s.light);
    bind('uBefore', s.past[ago]);
    bind('uMove', s.move);
    bind('uDepth', s.depthCopy);
    set('uTexel', [1 / w, 1 / h]);
    set('uHasBefore', past ? 1 : 0);
    set('uViewBack', back);
    set('uViewBefore', older);
    set('uExposure', exposureGuess());
    triangle();
    const smooth = s.past[1 - ago];
    let from = { t: smooth, w, h };
    for (const b of s.bloom) {
      use('bloomDown');
      onto(b.to, b.w, b.h);
      bind('uFrom', from.t);
      set('uTexel', [1 / from.w, 1 / from.h]);
      triangle();
      from = b;
    }
    use('meter');
    onto(meterTo[ago], 1, 1);
    bind('uFrom', from.t);
    bind('uBefore', meter[1 - ago]);
    set('uStep', 1 - Math.exp(-dt * 2.2));
    set('uHasBefore', before && frame > 12 ? 1 : 0); // the first pictures aren't worth getting used to
    triangle();
    gl.enable(G.BLEND);
    gl.blendFunc(G.SRC_ALPHA, G.ONE_MINUS_SRC_ALPHA);
    for (let i = s.bloom.length - 2; i >= 0; i--) {
      use('bloomUp');
      onto(s.bloom[i].to, s.bloom[i].w, s.bloom[i].h);
      bind('uFrom', s.bloom[i + 1].t);
      set('uTexel', [1 / s.bloom[i + 1].w, 1 / s.bloom[i + 1].h]);
      set('uShare', 0.62);
      triangle();
    }
    gl.disable(G.BLEND);
    let last = smooth;
    const far = scene.focus ?? Math.hypot(...sub(aim, eye));
    const wideOpen = long / Math.max(0.7, scene.aperture);
    // How wide a point of light gets, in pixels: aperture x focal length / film width x picture width.
    const spread = (wideOpen * long) / Math.max(0.05, far - long) / 0.036 * Math.max(w, h) * 0.5;
    const shutter = level.focus ? 0.5 : 0;
    if (level.focus && (spread > 0.7 || past)) {
      use('focus');
      onto(s.focusedTo, w, h);
      bind('uFrom', smooth);
      bind('uDepth', s.depthCopy);
      bind('uMove', s.move);
      set('uTexel', [1 / w, 1 / h]);
      set('uClip', [NEAR, 1e7]);
      set('uLens', [far, spread > 0.7 ? spread : 0, Math.min(18, h / 50), past ? Math.min(1, (shutter / 60) / Math.max(0.004, dt)) : 0]);
      set('uFrame', frame % 64);
      triangle();
      last = s.focused;
    }
    use('develop');
    onto(null, cw, ch);
    bind('uFrom', last);
    bind('uBloom', s.bloom[0]?.t ?? last);
    bind('uMeter', meter[ago]);
    set('uTexel', [1 / w, 1 / h]);
    set('uStops', scene.exposure + 0.8 * lying); // cameras make snow grey unless they are told
    set('uFrame', frame);
    set('uGrainy', 0.018);
    set('uFixed', fixedExposure);
    triangle();

    before = { eye: eye.slice(), steady, view, S };
    timeBefore = scene.time;
    s.fresh = false;
    lastView = steady;
  }
  /** The six sides of what a camera sees, as planes that point inwards. */
  function sidesOf(m) {
    const row = (i) => [m[i], m[4 + i], m[8 + i], m[12 + i]];
    const [x, y, z, w] = [0, 1, 2, 3].map(row);
    return [x, y].flatMap((a) => [w.map((v, i) => v + a[i]), w.map((v, i) => v - a[i])]).concat([w.map((v, i) => v + z[i])]);
  }
  /** What anything standing on the land needs to know. */
  function standing(scene, eye) {
    vista.share();
    set('uEye', eye);
    set('uWind', scene.wind.map((v) => Math.max(-14, Math.min(14, v))));
    set('uTime', scene.time);
    set('uTimeBefore', before ? timeBefore : scene.time);
  }
  const landLooks = () => [landBody.material, landBody.extra.steep, landBody.extra.high, landBody.shape.route && 'asphalt', landBody.shape.route && 'gravel'];
  function landUniforms(scene) {
    const { shape, color, extra: more } = landBody;
    const list = landLooks().map((name) => (name ? look(name) : null));
    vista.share();
    vista.shareSlopes();
    surfaces();
    set('uGround', list.flatMap((l) => (l ? [patternLayer(l.m.pattern), l.m.grain, l.m.rough, 1] : [0, 1, 1, 0])));
    set('uGroundColor', list.flatMap((l, i) => (!l ? [0, 0, 0] : i === 0 && color ? linear(color) : l.base)));
    set('uGroundShift', list.flatMap((l) => vista.wrap((l?.m.grain ?? 1) * 1024)));
    set('uAlps', [more.snowline - ground[1], shape.width / 2, vista.wrap(10)[1], 0]);
  }
  let lastView = null;
  let fixedExposure = 0;
  const exposureGuess = () => 0.15 / Math.max(1e-6, 0.12 * (sky.sun[1] * Math.max(0, Math.sin(sky.height)) + 6 * Math.max(0.0005, Math.sin(Math.max(0, sky.height) + 0.08))));

  // --- grass, water and particles ----------------------------------------------------------------------------------------

  function grassPatch(scene) {
    const lawn = scene.bodies.find((b) => (b.shape.kind === 'terrain' || b.shape.kind === 'ground') && find(b.material).pattern === 'grass' && Math.abs(b.facing[0]) + Math.abs(b.facing[2]) < 1e-6);
    if (!lawn) return null;
    if (lawn.shape.kind === 'terrain' && landTexture?.shape !== lawn.shape) {
      if (landTexture) gl.deleteTexture(landTexture.t);
      const { n, heights } = lawn.shape;
      const t = texture(n, n, G.R32F, { filter: G.NEAREST });
      gl.texSubImage2D(G.TEXTURE_2D, 0, 0, 0, n, n, G.RED, G.FLOAT, Float32Array.from(heights));
      landTexture = { shape: lawn.shape, t };
    }
    return lawn;
  }
  function grassUniforms(lawn, scene) {
    const land = lawn.shape.kind === 'terrain';
    bind('uLand', land ? landTexture.t : white);
    set('uLandBox', land ? [lawn.shape.across / 2, lawn.shape.n, 0, 1] : [1, 1, 0, 0]);
    set('uLandAt', lawn.position);
    set('uGrass', [level.tier ? 0.055 : 0.085, level.blades, 0.13, scene.time]);
    set('uWind', scene.wind.map((v) => Math.max(-8, Math.min(8, v))));
    set('uKind', 2);
    set('uGrassAt', lawnAt);
    set('uLawnAt', lawnAt);
    set('uSelfShade', lawnReach());
    set('uBase', lawn.color ? linear(lawn.color) : look(lawn.material).base);
    set('uGlow', [0, 0, 0]);
    set('uMetal', 0);
    for (const n of ['uPaintTex', 'uBumpTex', 'uRoughTex', 'uGlowTex']) bind(n, white);
    surfaces();
  }
  let lawnAt = [0, 0];
  const lawnReach = () => (level.tier ? 0.055 : 0.085) * level.blades * 0.5;
  function drawGrass() {
    gl.bindVertexArray(nothing);
    gl.drawArraysInstanced(G.TRIANGLE_STRIP, 0, 9, level.blades * level.blades);
  }

  let sea = null;
  function drawWater(scene, lit, s) {
    if (!sea) {
      // A square net that gets wider away from the camera.
      const N = level.tier ? 200 : 120;
      const data = [];
      const index = [];
      const along = (i) => {
        const t = (i / N) * 2 - 1;
        return Math.sign(t) * (Math.abs(t) * 30 + Math.abs(t) ** 6 * 4000);
      };
      for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) data.push(along(i), 0, along(j), 0, 1, 0, 0, 0);
      for (let j = 0; j < N; j++) {
        for (let i = 0; i < N; i++) {
          const a = j * (N + 1) + i;
          index.push(a, a + N + 1, a + 1, a + 1, a + N + 1, a + N + 2);
        }
      }
      sea = upload({ data: new Float32Array(data), index: new Uint32Array(index) });
    }
    gl.disable(G.CULL_FACE);
    use('water');
    lit();
    bind('uBehind', s.behind);
    const waves = scene.water.waves.slice(0, 8);
    set('uWaves', waves.length);
    set('uWave', [...waves.flatMap((q) => [q.size, q.kx, q.kz, q.speed]), ...Array(32 - waves.length * 4).fill(0)]);
    set('uWaveMore', [...waves.flatMap((q) => [q.px, q.pz, q.shift, 0]), ...Array(32 - waves.length * 4).fill(0)]);
    set('uWaveTime', scene.water.time);
    const blow = Math.hypot(scene.wind[0], scene.wind[2]);
    const caps = whitecaps(waves, blow);
    set('uCaps', [caps.from, caps.to]);
    set('uWindy', Math.max(blow, 4 * Math.sqrt(scene.water.height)));
    set('uRipple', 0.16 + Math.min(0.7, blow * 0.06) + Math.min(0.5, scene.water.height * 0.4));
    set('uRippleLayer', patternLayer('snow'));
    set('uWindWay', blow > 0.1 ? [scene.wind[0] / blow, 0, scene.wind[2] / blow] : [0.8, 0, 0.6]);
    gl.bindVertexArray(sea.vao);
    pointAt(counted);
    gl.drawElementsInstanced(G.TRIANGLES, sea.count, sea.type, 0, 1);
    gl.enable(G.CULL_FACE);
  }

  function drawPuffs(scene, lit, eye, looking) {
    const list = puffs.map((p) => ({ p, d: Math.hypot(...sub(p.at, eye)) })).sort((a, b) => b.d - a.d);
    list.forEach(({ p }, i) => {
      puffData.set([...p.at, p.size, p.kind, p.age, p.turn, p.bright, ...p.hue], i * 12);
    });
    gl.bindBuffer(G.ARRAY_BUFFER, puffBuffer);
    gl.bufferSubData(G.ARRAY_BUFFER, 0, puffData, 0, list.length * 12);
    gl.disable(G.CULL_FACE);
    gl.blendFunc(G.ONE, G.ONE_MINUS_SRC_ALPHA);
    use('puffs');
    lit();
    set('uRight', [looking[0], looking[4], looking[8]]);
    set('uUp', [looking[1], looking[5], looking[9]]);
    gl.bindVertexArray(puffVao);
    gl.drawArraysInstanced(G.TRIANGLE_STRIP, 0, 4, list.length);
  }

  return {
    prepare,
    render,
    strike,
    burst,
    strikeDown,
    gl,
    get quality() {
      return qualityNames.find((n) => LEVELS[n] === level);
    },
    get scale() {
      return scale;
    },
    set scale(v) {
      scale = Math.min(1, Math.max(0.4, v));
    },
    /** Uses one brightness instead of adjusting like an eye; 0 goes back to adjusting. */
    set exposure(v) {
      fixedExposure = v;
    },
    /** Where a place in the world is on the canvas, from 0 to 1, or null when it is behind the camera. */
    project([x, y, z]) {
      if (!lastView) return null;
      const m = lastView;
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      if (w <= 0) return null;
      return [(m[0] * x + m[4] * y + m[8] * z + m[12]) / w * 0.5 + 0.5, 0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w * 0.5, w];
    },
  };
}
