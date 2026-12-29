// Reads 3D models saved as .glb (binary glTF 2.0): shapes, colours, pictures, bones and
// movements. It also wraps each part in a simple solid, so models can be bumped into.

import { unpack } from './unpack.js';

const COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const KIND = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const MOST = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

const times = (a, b) => {
  const o = Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[r + 4] * b[c * 4 + 1] + a[r + 8] * b[c * 4 + 2] + a[r + 12] * b[c * 4 + 3];
  return o;
};
const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const compose = (t, [x, y, z, w], s) => [
  (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
  2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
  2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
  t[0], t[1], t[2], 1,
];
const point = (m, x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
const arrow = (m, x, y, z) => {
  const v = [m[0] * x + m[4] * y + m[8] * z, m[1] * x + m[5] * y + m[9] * z, m[2] * x + m[6] * y + m[10] * z];
  const l = Math.hypot(...v) || 1;
  return v.map((q) => q / l);
};

/**
 * @param {ArrayBuffer | Uint8Array} bytes the file
 * @returns {object} { height, parts, hulls, clips, pose, images }
 */
export function readModel(bytes) {
  const file = ArrayBuffer.isView(bytes) ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  if (file.length < 20 || view.getUint32(0, true) !== 0x46546c67) throw new Error('this is not a .glb model');
  let json = null;
  let bin = null;
  for (let at = 12; at + 8 <= file.length;) {
    const [size, type] = [view.getUint32(at, true), view.getUint32(at + 4, true)];
    const body = file.subarray(at + 8, at + 8 + size);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body));
    else if (type === 0x004e4942) bin = body;
    at += 8 + size;
  }
  if (!json) throw new Error('this .glb model is damaged');
  // Everything else a model can ask for (lamps, special varnishes and so on) can be left out without harm.
  const hard = (json.extensionsRequired ?? []).filter((e) => ['KHR_draco_mesh_compression', 'KHR_texture_basisu'].includes(e));
  if (hard.length) throw new Error(`this model is compressed in a way Koalistic can't read (${hard.join(', ')}). Export it again without compression`);

  const unpacked = new Map();
  /** The bytes of one stretch of the file, and where in them it begins. */
  const stretch = (i) => {
    const b = json.bufferViews[i];
    const small = b.extensions?.EXT_meshopt_compression ?? b.extensions?.KHR_meshopt_compression;
    if (!small) return [bin, b.byteOffset ?? 0, b.byteStride];
    if (!unpacked.has(i)) unpacked.set(i, unpack(small, bin.slice(small.byteOffset ?? 0, (small.byteOffset ?? 0) + small.byteLength)));
    return [unpacked.get(i), 0, b.byteStride ?? small.byteStride];
  };
  const read = (i) => {
    const a = json.accessors[i];
    const n = COUNT[a.type];
    const Type = KIND[a.componentType];
    const out = new Float32Array(a.count * n);
    const fill = (viewIndex, offset, count, put) => {
      const [store, first, gap] = stretch(viewIndex);
      const each = Type.BYTES_PER_ELEMENT * n;
      const stride = gap ?? each;
      const start = first + offset;
      for (let k = 0; k < count; k++) {
        const from = start + k * stride;
        const part = new Type(store.slice(from, from + each).buffer);
        put(k, part);
      }
    };
    const scale = a.normalized ? 1 / MOST[a.componentType] : 1;
    if (a.bufferView !== undefined) fill(a.bufferView, a.byteOffset ?? 0, a.count, (k, p) => { for (let j = 0; j < n; j++) out[k * n + j] = Math.max(-1e30, p[j] * scale); });
    if (a.sparse) {
      const { indices, values, count } = a.sparse;
      const where = [];
      const [store, first] = stretch(indices.bufferView);
      const I = KIND[indices.componentType];
      const start = first + (indices.byteOffset ?? 0);
      for (const v of new I(store.slice(start, start + count * I.BYTES_PER_ELEMENT).buffer)) where.push(v);
      fill(values.bufferView, values.byteOffset ?? 0, count, (k, p) => { for (let j = 0; j < n; j++) out[where[k] * n + j] = p[j] * scale; });
    }
    return out;
  };

  const images = (json.images ?? []).map((im) => {
    if (im.bufferView === undefined) return null;
    const b = json.bufferViews[im.bufferView];
    return { type: im.mimeType, bytes: bin.slice(b.byteOffset ?? 0, (b.byteOffset ?? 0) + b.byteLength) };
  });
  const imageOf = (t) => {
    if (t === undefined) return null;
    const { source, extensions } = json.textures[t.index];
    return source ?? extensions?.EXT_texture_webp?.source ?? null;
  };
  const lookOf = (i) => {
    const m = json.materials?.[i] ?? {};
    const old = m.extensions?.KHR_materials_pbrSpecularGlossiness; // how shine was described before
    const p = old ? { baseColorFactor: old.diffuseFactor, baseColorTexture: old.diffuseTexture, roughnessFactor: 1 - (old.glossinessFactor ?? 1) * 0.7, metallicFactor: 0 } : m.pbrMetallicRoughness ?? {};
    const glow = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
    const coat = m.extensions?.KHR_materials_clearcoat;
    const alpha = p.baseColorFactor?.[3] ?? 1;
    return {
      name: m.name ?? '',
      // How much light goes through: windows, bottles and so on.
      clear: m.extensions?.KHR_materials_transmission?.transmissionFactor ?? (m.alphaMode === 'BLEND' ? 1 - alpha : 0),
      coat: coat?.clearcoatFactor ? Math.max(0.03, coat.clearcoatRoughnessFactor ?? 0) : 0,
      color: (p.baseColorFactor ?? [1, 1, 1, 1]).slice(0, 3), rough: p.roughnessFactor ?? 1, metal: p.metallicFactor ?? 1,
      glow: (m.emissiveFactor ?? [0, 0, 0]).map((v) => v * glow * 2),
      pictures: { paint: imageOf(p.baseColorTexture), surface: imageOf(p.metallicRoughnessTexture), bump: imageOf(m.normalTexture), glowing: imageOf(m.emissiveTexture) },
      paint: null, surface: null, bump: null, glowing: null,
    };
  };

  // --- the tree of nodes ----------------------------------------------------------------------
  const nodes = (json.nodes ?? []).map((n) => ({ ...n, t: n.translation ?? [0, 0, 0], r: n.rotation ?? [0, 0, 0, 1], s: n.scale ?? [1, 1, 1] }));
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? nodes.map((_, i) => i).filter((i) => !nodes.some((n) => n.children?.includes(i)));
  /** Where every node is, with some of them moved. */
  const placeAll = (moved = new Map()) => {
    const out = Array(nodes.length).fill(ONE);
    const visit = (i, up) => {
      const n = nodes[i];
      const m = moved.get(i);
      out[i] = times(up, n.matrix && !m ? n.matrix : compose(m?.t ?? n.t, m?.r ?? n.r, m?.s ?? n.s));
      n.children?.forEach((c) => visit(c, out[i]));
    };
    roots.forEach((i) => visit(i, ONE));
    return out;
  };
  const still = placeAll();
  const skins = (json.skins ?? []).map((s) => ({ joints: s.joints, back: s.inverseBindMatrices === undefined ? null : read(s.inverseBindMatrices) }));
  const bones = (skin, world) => skin.joints.map((j, i) => (skin.back ? times(world[j], Array.from(skin.back.subarray(i * 16, i * 16 + 16))) : world[j]));

  /** Where pictures lie on a surface, when the file moves or stretches them. */
  const laid = (uv, i) => {
    const m = json.materials?.[i] ?? {};
    const t = (m.pbrMetallicRoughness?.baseColorTexture ?? m.normalTexture ?? m.pbrMetallicRoughness?.metallicRoughnessTexture)?.extensions?.KHR_texture_transform;
    if (!t) return uv;
    const { offset = [0, 0], rotation = 0, scale = [1, 1] } = t;
    const [s, c] = [Math.sin(rotation), Math.cos(rotation)];
    for (let k = 0; k < uv.length; k += 2) {
      const [u, v] = [uv[k] * scale[0], uv[k + 1] * scale[1]];
      [uv[k], uv[k + 1]] = [c * u + s * v + offset[0], c * v - s * u + offset[1]];
    }
    return uv;
  };

  const parts = [];
  nodes.forEach((n, i) => {
    if (n.mesh === undefined) return;
    for (const prim of json.meshes[n.mesh].primitives) {
      if ((prim.mode ?? 4) !== 4 || prim.attributes.POSITION === undefined) continue;
      const place = read(prim.attributes.POSITION);
      const count = place.length / 3;
      const index = prim.indices === undefined ? Uint32Array.from({ length: count }, (_, k) => k) : Uint32Array.from(read(prim.indices));
      parts.push({
        node: i, count, index, place,
        normal: prim.attributes.NORMAL === undefined ? smooth(place, index) : read(prim.attributes.NORMAL),
        uv: prim.attributes.TEXCOORD_0 === undefined ? new Float32Array(count * 2) : laid(read(prim.attributes.TEXCOORD_0), prim.material),
        joints: prim.attributes.JOINTS_0 === undefined ? null : read(prim.attributes.JOINTS_0),
        weights: prim.attributes.WEIGHTS_0 === undefined ? null : read(prim.attributes.WEIGHTS_0),
        skin: n.skin === undefined ? null : skins[n.skin],
        look: lookOf(prim.material),
      });
    }
  });
  if (!parts.length) throw new Error('this model has no triangles in it');

  /** Eight numbers for each corner of a part, posed. Models face +z in files and -z in games. */
  const bake = (part, world, into) => {
    const data = into ?? new Float32Array(part.count * 8);
    const set = part.skin ? bones(part.skin, world) : null;
    const m0 = world[part.node];
    for (let v = 0; v < part.count; v++) {
      let m = m0;
      if (set && part.weights) {
        m = Array(16).fill(0);
        for (let k = 0; k < 4; k++) {
          const w = part.weights[v * 4 + k];
          if (w === 0) continue;
          const b = set[part.joints[v * 4 + k]];
          for (let q = 0; q < 16; q++) m[q] += b[q] * w;
        }
      }
      const p = point(m, part.place[v * 3], part.place[v * 3 + 1], part.place[v * 3 + 2]);
      const n = arrow(m, part.normal[v * 3], part.normal[v * 3 + 1], part.normal[v * 3 + 2]);
      data.set([-p[0] - shift[0], p[1] - shift[1], -p[2] - shift[2], -n[0], n[1], -n[2], part.uv[v * 2], part.uv[v * 2 + 1]], v * 8);
    }
    return data;
  };
  const shift = [0, 0, 0];
  const low = [Infinity, Infinity, Infinity];
  const high = [-Infinity, -Infinity, -Infinity];
  const baked = parts.map((p) => bake(p, still));
  for (const d of baked) {
    for (let i = 0; i < d.length; i++) {
      if (i % 8 > 2) continue;
      low[i % 8] = Math.min(low[i % 8], d[i]);
      high[i % 8] = Math.max(high[i % 8], d[i]);
    }
  }
  for (let k = 0; k < 3; k++) shift[k] = (low[k] + high[k]) / 2;
  baked.forEach((d) => {
    for (let i = 0; i < d.length; i++) if (i % 8 < 3) d[i] -= shift[i % 8];
  });
  // A colour given in the game repaints the parts called paint, or everything if there are none.
  const painted = parts.filter((p) => /paint/i.test(p.look.name));
  for (const p of parts) p.look.tinted = !painted.length || painted.includes(p);
  const made = parts.map((p, i) => ({ mesh: { data: baked[i], index: p.index }, look: p.look, source: p }));

  // One solid for a figure that bends, or one for each part of a thing that doesn't.
  const clouds = parts.some((p) => p.skin) || parts.length > 24 ? [baked.flatMap((d) => cornersOf(d))] : baked.map(cornersOf);
  const hulls = clouds.map(wrapUp).filter(Boolean);

  const clips = Object.fromEntries((json.animations ?? []).map((a, i) => [a.name ?? `clip ${i + 1}`, {
    tracks: a.channels.filter((c) => c.target.node !== undefined && ['translation', 'rotation', 'scale'].includes(c.target.path)).map((c) => {
      const s = a.samplers[c.sampler];
      return { node: c.target.node, what: { translation: 't', rotation: 'r', scale: 's' }[c.target.path], times: read(s.input), values: read(s.output), way: s.interpolation ?? 'LINEAR' };
    }),
  }]));
  for (const c of Object.values(clips)) c.seconds = Math.max(0.001, ...c.tracks.map((t) => t.times.at(-1)));

  return {
    height: Math.max(1e-6, high[1] - low[1]),
    size: high.map((v, k) => v - low[k]),
    parts: made,
    hulls: hulls.length ? hulls : [wrapUp([[-0.5, -0.5, -0.5], [0.5, -0.5, -0.5], [0.5, 0.5, -0.5], [-0.5, 0.5, -0.5], [-0.5, -0.5, 0.5], [0.5, -0.5, 0.5], [0.5, 0.5, 0.5], [-0.5, 0.5, 0.5]])],
    clips,
    images,
    /** Corners of every part at one moment of a movement, written into `into` when given. */
    pose(name, seconds, into = []) {
      const clip = clips[name];
      if (!clip) return null;
      const t = ((seconds % clip.seconds) + clip.seconds) % clip.seconds;
      const moved = new Map();
      for (const track of clip.tracks) {
        if (!moved.has(track.node)) moved.set(track.node, {});
        moved.get(track.node)[track.what] = valueAt(track, t);
      }
      const world = placeAll(moved);
      return parts.map((p, i) => bake(p, world, into[i]));
    },
  };
}

function valueAt({ times: T, values, what, way }, t) {
  const n = what === 'r' ? 4 : 3;
  let i = 0;
  while (i + 1 < T.length && T[i + 1] <= t) i++;
  const j = Math.min(T.length - 1, i + 1);
  const wide = way === 'CUBICSPLINE' ? n * 3 : n;
  const skip = way === 'CUBICSPLINE' ? n : 0;
  const get = (k) => Array.from(values.subarray(k * wide + skip, k * wide + skip + n));
  const [a, b] = [get(i), get(j)];
  if (way === 'STEP' || i === j) return a;
  const f = Math.min(1, Math.max(0, (t - T[i]) / (T[j] - T[i])));
  if (n === 3) return a.map((v, k) => v + (b[k] - v) * f);
  const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
  const q = a.map((v, k) => v * (1 - f) + b[k] * s * f);
  const l = Math.hypot(...q) || 1;
  return q.map((v) => v / l);
}

function smooth(place, index) {
  const n = new Float32Array(place.length);
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3];
    const u = [0, 1, 2].map((k) => place[b + k] - place[a + k]);
    const v = [0, 1, 2].map((k) => place[c + k] - place[a + k]);
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const p of [a, b, c]) for (let k = 0; k < 3; k++) n[p + k] += f[k];
  }
  return n;
}

const cornersOf = (d) => {
  const out = [];
  for (let i = 0; i < d.length; i += 8) out.push([d[i], d[i + 1], d[i + 2]]);
  return out;
};

/**
 * The tightest flat-faced solid around some points, simplified. It keeps the points that reach
 * furthest in many directions, then finds every plane with all of them on one side.
 */
export function wrapUp(points) {
  const most = (k, way) => points.reduce((m, p) => Math.max(m, p[k] * way), -Infinity);
  const size = Math.max(1e-6, ...[0, 1, 2].map((k) => most(k, 1) + most(k, -1)));
  const keep = [];
  const N = 20;
  const ways = Array.from({ length: N }, (_, i) => {
    const y = 1 - (2 * (i + 0.5)) / N;
    const r = Math.sqrt(1 - y * y);
    return [r * Math.cos(i * 2.399963), y, r * Math.sin(i * 2.399963)];
  });
  for (const x of [-1, 0, 1]) for (const y of [-1, 0, 1]) for (const z of [-1, 0, 1]) if (x || y || z) ways.push([x, y, z]);
  for (const w of ways) {
    let top = -Infinity;
    let best = null;
    for (const p of points) {
      const d = p[0] * w[0] + p[1] * w[1] + p[2] * w[2];
      if (d > top + size * 1e-7) [top, best] = [d, p];
    }
    if (best && !keep.some((q) => Math.hypot(q[0] - best[0], q[1] - best[1], q[2] - best[2]) < size * 0.06)) keep.push(best);
  }
  // A flat sheet still needs some thickness to be solid.
  for (let k = 0; k < 3; k++) {
    const [lo, hi] = [Math.min(...keep.map((p) => p[k])), Math.max(...keep.map((p) => p[k]))];
    if (hi - lo < size * 0.02) keep.push(...keep.slice().map((p) => p.map((v, a) => (a === k ? v + size * 0.02 : v))));
  }
  const planes = [];
  const faces = [];
  const slack = size * 1e-4;
  for (let a = 0; a < keep.length; a++) {
    for (let b = a + 1; b < keep.length; b++) {
      for (let c = b + 1; c < keep.length; c++) {
        const u = keep[b].map((v, k) => v - keep[a][k]);
        const v = keep[c].map((q, k) => q - keep[a][k]);
        let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
        const l = Math.sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]);
        if (l < size * size * 1e-5) continue;
        n = n.map((q) => q / l);
        let d = n[0] * keep[a][0] + n[1] * keep[a][1] + n[2] * keep[a][2];
        const far = keep.map((p) => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d);
        const above = far.some((q) => q > slack);
        const below = far.some((q) => q < -slack);
        if (above && below) continue;
        if (above) [n, d] = [n.map((q) => -q), -d];
        if (planes.some((p) => p.n[0] * n[0] + p.n[1] * n[1] + p.n[2] * n[2] > 0.9999)) continue;
        const on = far.flatMap((q, i) => (Math.abs(q) <= slack ? [i] : []));
        const mid = [0, 1, 2].map((k) => on.reduce((s, i) => s + keep[i][k], 0) / on.length);
        const x = keep[on[0]].map((q, k) => q - mid[k]);
        const y = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]];
        const angle = (i) => {
          const p = keep[i].map((q, k) => q - mid[k]);
          return Math.atan2(p[0] * y[0] + p[1] * y[1] + p[2] * y[2], p[0] * x[0] + p[1] * x[1] + p[2] * x[2]);
        };
        planes.push({ n, d });
        faces.push(corners(on.sort((p, q) => angle(p) - angle(q)), keep, n));
      }
    }
  }
  if (faces.length < 4) return null;
  const used = [...new Set(faces.flat())];
  return { points: used.map((i) => keep[i]), faces: faces.map((f) => f.map((i) => used.indexOf(i))) };
}
/** Drops points that lie along an edge instead of at a corner. */
function corners(face, points, n) {
  const out = face.filter((_, i) => {
    const [a, b, c] = [points[face[(i + face.length - 1) % face.length]], points[face[i]], points[face[(i + 1) % face.length]]];
    const u = b.map((v, k) => v - a[k]);
    const v = c.map((q, k) => q - b[k]);
    const t = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    return t[0] * n[0] + t[1] * n[1] + t[2] * n[2] > 1e-6 * Math.hypot(...u) * Math.hypot(...v);
  });
  return out.length >= 3 ? out : face;
}

/** Decodes a model's pictures in a browser, so that they can be drawn. */
export async function decodePictures(model) {
  if (typeof createImageBitmap !== 'function') return model;
  const pictures = await Promise.all(model.images.map((im) => (im ? createImageBitmap(new Blob([im.bytes], { type: im.type }), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' }).catch(() => null) : null)));
  for (const p of model.parts) for (const [what, i] of Object.entries(p.look.pictures)) p.look[what] = i === null ? null : pictures[i];
  return model;
}
