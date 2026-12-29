// Cloth: a net of points joined by threads that can't stretch (extended position-based
// dynamics). It hangs, blows in the wind and drapes over bodies, but doesn't push them back.

import { rotate } from './maths.js';

const STEPS = 4;
const { sqrt, min, max, abs, round } = Math;

export function createCloths(defs, find) {
  const sheets = defs.map((d) => {
    const grid = max(0.02, d.grid ?? max(d.width, d.height) / 16);
    const across = min(48, max(2, round(d.width / grid)));
    const down = min(48, max(2, round(d.height / grid)));
    const [nx, ny] = [across + 1, down + 1];
    const facing = d.facing ?? [0, 0, 0, 1];
    const rest = new Float64Array(nx * ny * 3);
    const held = new Uint8Array(nx * ny);
    const hold = d.pin ?? 'top';
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        const p = rotate(facing, [(i / across - 0.5) * d.width, -(j / down) * d.height, 0]);
        for (let a = 0; a < 3; a++) rest[k * 3 + a] = p[a] + d.position[a];
        if ((hold === 'top' && j === 0) || (hold === 'left' && i === 0) || (hold === 'corners' && j === 0 && (i === 0 || i === across))) held[k] = 1;
      }
    }
    const threads = [];
    const join = (a, b, give) => {
      const l = sqrt([0, 1, 2].reduce((sum, k) => sum + (rest[a * 3 + k] - rest[b * 3 + k]) * (rest[a * 3 + k] - rest[b * 3 + k]), 0));
      threads.push([a, b, l, give]);
    };
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (i + 1 < nx) join(k, k + 1, 0);
        if (j + 1 < ny) join(k, k + nx, 0);
        if (i + 1 < nx && j + 1 < ny) {
          join(k, k + nx + 1, 2e-5);
          join(k + 1, k + nx, 2e-5);
        }
        if (i + 2 < nx) join(k, k + 2, 4e-4);
        if (j + 2 < ny) join(k, k + 2 * nx, 4e-4);
      }
    }
    return { name: d.name, nx, ny, rest, held, threads, weight: d.weight ?? 0.25, cell: (d.width / across) * (d.height / down), material: find(d.material ?? 'cloth'), color: d.color ?? null, width: d.width, height: d.height };
  });

  const start = () => sheets.map((s) => ({ p: s.rest.slice(), v: new Float64Array(s.rest.length) }));

  return {
    sheets,
    start,
    copy: (list) => list.map((t) => ({ p: t.p.slice(), v: t.v.slice() })),
    step(list, world, dt) {
      if (!sheets.length) return;
      const h = dt / STEPS;
      const { env } = world;
      sheets.forEach((s, n) => {
        const { p, v } = list[n];
        const N = s.nx * s.ny;
        const solids = near(world, s, p);
        const before = new Float64Array(p.length);
        for (let step = 0; step < STEPS; step++) {
          before.set(p);
          for (let k = 0; k < N; k++) {
            if (s.held[k]) continue;
            for (let a = 0; a < 3; a++) v[k * 3 + a] = (v[k * 3 + a] + h * env.gravity[a]) * (1 - 0.15 * h);
          }
          if (env.air > 0) blow(s, p, v, env, h);
          for (let i = 0; i < p.length; i++) p[i] += h * v[i];
          for (const [a, b, l, give] of s.threads) {
            const [i, j] = [a * 3, b * 3];
            const [wa, wb] = [s.held[a] ? 0 : 1, s.held[b] ? 0 : 1];
            if (wa + wb === 0) continue;
            const [x, y, z] = [p[j] - p[i], p[j + 1] - p[i + 1], p[j + 2] - p[i + 2]];
            const d = sqrt(x * x + y * y + z * z);
            if (d < 1e-9) continue;
            const k = (d - l) / (d * (wa + wb + give / (h * h)));
            p[i] += wa * k * x;
            p[i + 1] += wa * k * y;
            p[i + 2] += wa * k * z;
            p[j] -= wb * k * x;
            p[j + 1] -= wb * k * y;
            p[j + 2] -= wb * k * z;
          }
          for (const o of solids) for (let k = 0; k < N; k++) if (!s.held[k]) keepOut(o, p, before, k * 3);
          for (let i = 0; i < p.length; i++) v[i] = (p[i] - before[i]) / h;
        }
      });
    },
  };

  /** Wind pushes on each square by how much it faces the wind. */
  function blow(s, p, v, env, h) {
    const k = (0.5 * env.air * 1.2 * h) / (s.weight * 4);
    for (let j = 0; j + 1 < s.ny; j++) {
      for (let i = 0; i + 1 < s.nx; i++) {
        const [a, b, c, d] = [j * s.nx + i, j * s.nx + i + 1, (j + 1) * s.nx + i, (j + 1) * s.nx + i + 1].map((q) => q * 3);
        const u = [0, 1, 2].map((q) => p[d + q] - p[a + q]);
        const w = [0, 1, 2].map((q) => p[c + q] - p[b + q]);
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        const l = sqrt(n[0] * n[0] + n[1] * n[1] + n[2] * n[2]) || 1;
        const r = [0, 1, 2].map((q) => env.wind[q] - (v[a + q] + v[b + q] + v[c + q] + v[d + q]) / 4);
        const f = (r[0] * n[0] + r[1] * n[1] + r[2] * n[2]) / l;
        const g = (k * f * min(abs(f), 40)) / l;
        for (const q of [a, b, c, d]) if (!s.held[q / 3]) for (let e = 0; e < 3; e++) v[q + e] += g * n[e];
      }
    }
  }

  function near(world, s, p) {
    const low = [Infinity, Infinity, Infinity];
    const high = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i++) {
      low[i % 3] = min(low[i % 3], p[i]);
      high[i % 3] = max(high[i % 3], p[i]);
    }
    return world.bodies.filter((o) => {
      if (!o.$active || o.$ghost || !['sphere', 'box', 'capsule', 'cylinder', 'ground'].includes(o.$shape.kind)) return false;
      if (o.$shape.kind === 'ground') return true;
      const r = world.physics.bodies[o.b].solid.radius + 0.3;
      return [0, 1, 2].every((k) => o.$position[k] + r > low[k] && o.$position[k] - r < high[k]);
    });
  }

  function keepOut(o, p, before, i) {
    const s = o.$shape;
    const q = o.$facing;
    const back = [-q[0], -q[1], -q[2], q[3]];
    const l = rotate(back, [p[i] - o.$position[0], p[i + 1] - o.$position[1], p[i + 2] - o.$position[2]]);
    const skin = 0.01;
    let out = null;
    if (s.kind === 'ground') {
      if (l[1] < skin) out = [l[0], skin, l[2]];
    } else if (s.kind === 'box') {
      const half = [s.w / 2 + skin, s.h / 2 + skin, s.d / 2 + skin];
      const deep = half.map((v, k) => v - abs(l[k]));
      if (deep.every((v) => v > 0)) {
        const k = deep.indexOf(min(...deep));
        out = l.slice();
        out[k] = l[k] < 0 ? -half[k] : half[k];
      }
    } else {
      const r = s.r + skin;
      const half = s.kind === 'sphere' ? 0 : s.kind === 'capsule' ? s.h / 2 - s.r : s.h / 2;
      if (s.kind === 'cylinder' && abs(l[1]) > half + skin) return;
      const y = min(half, max(-half, l[1]));
      const d = [l[0], s.kind === 'cylinder' ? 0 : l[1] - y, l[2]];
      const far = sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
      if (far < r && far > 1e-9) out = [(d[0] / far) * r, (s.kind === 'cylinder' ? l[1] : y) + (d[1] / far) * r, (d[2] / far) * r];
    }
    if (!out) return;
    const w = rotate(q, out);
    // Cloth grips what it lies on.
    for (let k = 0; k < 3; k++) {
      p[i + k] = w[k] + o.$position[k];
      before[i + k] += (p[i + k] - before[i + k]) * 0.35;
    }
  }
}
