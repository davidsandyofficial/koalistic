// Gets endless land ready for a photograph: triangles that are small near the camera and large
// far away, and the plants and stones that the camera can see. The result is plain data, so it
// can be sent to other processor cores.

import { hash2, landHeight, toRoad } from './land.js';
import { noise } from './maths.js';
import { lensFor } from './scene.js';
import { PLANTS, PLANT_STRIDE, leafPicture } from './plants.js';

const { floor, hypot, max, min, abs, ceil } = Math;
const HALF = 96; // cells from the middle of a ring to its edge
const BLOCK = 8;
const RINGS = 9;
const NEAREST = 0.5; // metres along the smallest cell

const patchAt = (x, z) => noise(x / 140, z / 140) * 0.6 + noise(x / 37, z / 37) * 0.4 + noise(x / 9, z / 9) * 0.25;

/**
 * @param {object} scene from sim.scene()
 * @param {{ eye: number[], target: number[] }} view
 * @param {number} aspect
 * @returns {object} the scene without its landscape, with `baked` holding what stands in for it
 */
export function bakeLand(scene, view, aspect) {
  const body = scene.bodies.find((b) => b.shape.kind === 'landscape');
  if (!body) return scene;
  const L = body.shape;
  const [ox, oy, oz] = body.position;
  const { eye, target } = view;
  const [ex, ez] = [eye[0] - ox, eye[2] - oz];
  // What the camera sees, from above: a wedge, a little wider than the picture.
  const way = [target[0] - eye[0], target[2] - eye[2]];
  const flat = hypot(...way);
  const steep = flat < 0.35 * abs(target[1] - eye[1]);
  const ahead = [way[0] / (flat || 1), way[1] / (flat || 1)];
  const open = Math.atan((0.018 / lensFor(scene, aspect)) * (aspect >= 1 ? 1 : max(0.62, aspect))) + 0.12;
  const seen = (x, z, r) => {
    const [dx, dz] = [x - ex + ahead[0] * 3, z - ez + ahead[1] * 3];
    const d = hypot(dx, dz);
    if (steep || d < r + 14) return true;
    return Math.acos(min(1, max(-1, (dx * ahead[0] + dz * ahead[1]) / d))) < open + Math.asin(min(1, r / d));
  };

  const data = [];
  const index = [];
  const base = [ox + ex, oz + ez]; // corners are kept relative to this, to keep them exact
  for (let k = 0; k < RINGS; k++) {
    const cell = NEAREST * 2 ** k;
    const wide = cell * BLOCK;
    const [ci, cj] = [floor(ex / wide), floor(ez / wide)];
    const n = HALF / BLOCK;
    const ids = new Map();
    const corner = (i, j) => {
      const key = i * 1048576 + j;
      let id = ids.get(key);
      if (id === undefined) {
        const [x, z] = [i * cell, j * cell];
        const h = landHeight(L, x, z);
        const e = max(0.25, cell * 0.5);
        const [sx, sz] = [(landHeight(L, x + e, z) - h) / e, (landHeight(L, x, z + e) - h) / e];
        const l = hypot(sx, 1, sz);
        id = data.length / 8;
        ids.set(key, id);
        data.push(x + ox - base[0], h + oy, z + oz - base[1], -sx / l, 1 / l, -sz / l, L.route ? toRoad(L, x, z)[0] : 1e4, patchAt(x, z));
      }
      return id;
    };
    for (let b = -n; b < n; b++) {
      for (let a = -n; a < n; a++) {
        // Skip what the ring inside already covers, but let the two overlap by a little.
        if (k > 0 && a >= -n / 2 + 1 && a < n / 2 - 1 && b >= -n / 2 + 1 && b < n / 2 - 1) continue;
        const [i0, j0] = [(ci + a) * BLOCK, (cj + b) * BLOCK];
        const step = seen((i0 + BLOCK / 2) * cell, (j0 + BLOCK / 2) * cell, wide * 0.71) ? 1 : BLOCK;
        for (let j = 0; j < BLOCK; j += step) {
          for (let i = 0; i < BLOCK; i += step) {
            const q = [corner(i0 + i, j0 + j), corner(i0 + i + step, j0 + j), corner(i0 + i, j0 + j + step), corner(i0 + i + step, j0 + j + step)];
            index.push(q[0], q[2], q[1], q[1], q[2], q[3]);
          }
        }
      }
    }
  }

  // What grows here, chosen by the same rules as the live picture.
  const plants = [];
  const reach = { pine: 1100, tree: 900, bush: 160, tussock: 42, stone: 110 };
  scene.scatter.forEach((s, n) => {
    const plan = PLANTS[s.kind];
    if (!plan) return;
    const gap = max(s.kind === 'tussock' ? 0.5 : 0.8, s.spacing);
    const seed = 17 + n * 101;
    const r = reach[s.kind];
    const items = [];
    for (let j = floor((ez - r) / gap); j <= ceil((ez + r) / gap); j++) {
      for (let i = floor((ex - r) / gap); i <= ceil((ex + r) / gap); i++) {
        const d = hypot((i + 0.5) * gap - ex, (j + 0.5) * gap - ez);
        if (d > r || !seen((i + 0.5) * gap, (j + 0.5) * gap, s.kind === 'pine' || s.kind === 'tree' ? 9 : 2)) continue;
        const h = hash2(i + seed, j + seed);
        const g = hash2(j + 9173, i + 421 + seed);
        const w = hash2(j * 3 + 77, i + seed);
        const x = (i + 0.5 + ((h & 0xffff) / 65535 - 0.5) * 0.86) * gap;
        const z = (j + 0.5 + ((h >>> 16) / 65535 - 0.5) * 0.86) * gap;
        const pick = (g & 0xffff) / 65535;
        const other = (g >>> 16) / 65535;
        if (s.where && pick >= s.where(x, z)) continue;
        if (L.route && abs(toRoad(L, x, z)[0]) - L.width / 2 < plan.clear) continue;
        const y = landHeight(L, x, z);
        if (plan.green && scene.water && y + oy < scene.water.level + 0.25) continue;
        const slope = [(landHeight(L, x + 0.5, z) - y) / 0.5, (landHeight(L, x, z + 0.5) - y) / 0.5];
        if (1 / hypot(slope[0], 1, slope[1]) < plan.steep + (other - 0.5) * 0.08) continue;
        let size = plan.size[0] + (plan.size[1] - plan.size[0]) * other * other;
        if (plan.green) {
          const cold = (y - body.extra.snowline + 330) / 260 + (pick - 0.5) * 0.8;
          if (cold > 1) continue;
          size *= 1 - 0.55 * min(1, max(0, cold));
        }
        const lean = s.kind === 'tussock' || s.kind === 'stone' ? 1 : 0;
        const detail = d < (s.kind === 'tussock' ? 12 : 60) ? 0 : 1;
        items.push(x + ox - base[0], y + oy - 0.03 - (1 - lean) * min(0.5, hypot(...slope) * 0.35), z + oz - base[1], size, ((w & 1023) / 1024) * 6.2832, slope[0] * lean, slope[1] * lean, ((w >>> 10) & 1023) / 1024, ((w >>> 20) % plan.variants.length) * 2 + detail);
      }
    }
    plants.push({ kind: s.kind, color: s.color ?? plan.color, bark: plan.bark, thin: plan.thin, green: plan.green, items: Float32Array.from(items), meshes: plan.variants.flatMap((make) => make().slice(0, 2)) });
  });

  const { extra, material, color } = body;
  return {
    ...scene,
    bodies: scene.bodies.filter((b) => b !== body),
    scatter: [],
    baked: {
      base, data: Float32Array.from(data), index: Uint32Array.from(index),
      material, color, steep: extra.steep, high: extra.high, snowline: extra.snowline + oy, width: L.width,
      plants, stride: PLANT_STRIDE, leaves: plants.some((p) => p.green) ? leafPicture(256) : null,
    },
  };
}
