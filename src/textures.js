// Surfaces grown from maths instead of loaded from image files. Every pattern tiles, and is
// written as a small function of position that gives colour, height and roughness.

const TAU = Math.PI * 2;
const { floor, abs, sqrt, min, max, sin, cos } = Math;
const mix = (a, b, t) => a + (b - a) * t;
const step = (a, b, x) => {
  const t = min(1, max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const hash = (x, y, s) => {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(s, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
};
const wrap = (i, n) => ((i % n) + n) % n;

// Which way the noise leans at every corner of a grid, and where the points of cells() lie. They are the same for
// every texel, so they are worked out once for each grid; a full-size pattern asks for them a hundred million times.
const grids = new Array(1024);
function gridFor(nx, ny, s, points) {
  const at = (nx * 31 + ny * 7 + s * 5 + points) & 1023;
  const old = grids[at];
  if (old !== undefined && old.nx === nx && old.ny === ny && old.s === s && old.points === points) return old;
  const N = nx * ny;
  const g = { nx, ny, s, points, x: new Float64Array(N), y: new Float64Array(N), id: points ? new Float64Array(N) : null };
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      if (points) [g.x[k], g.y[k], g.id[k]] = [hash(i, j, s) - 0.5, hash(i, j, s + 91) - 0.5, hash(i, j, s + 7)];
      else {
        const t = hash(i, j, s) * TAU;
        g.x[k] = cos(t);
        g.y[k] = sin(t);
      }
    }
  }
  grids[at] = g;
  return g;
}

/** Smooth noise from -1 to 1 that repeats every nx by ny cells. */
function noise(u, v, nx, ny, s) {
  const x = u * nx;
  const y = v * ny;
  const i = floor(x);
  const j = floor(y);
  const a = x - i;
  const b = y - j;
  const p = a * a * a * (a * (a * 6 - 15) + 10);
  const q = b * b * b * (b * (b * 6 - 15) + 10);
  const { x: X, y: Y } = gridFor(nx, ny, s, 0);
  const i0 = wrap(i, nx);
  const i1 = i0 + 1 === nx ? 0 : i0 + 1;
  const j0 = wrap(j, ny);
  const up = j0 * nx;
  const down = j0 + 1 === ny ? 0 : up + nx;
  const low = mix(X[up + i0] * a + Y[up + i0] * b, X[up + i1] * (a - 1) + Y[up + i1] * b, p);
  const high = mix(X[down + i0] * a + Y[down + i0] * (b - 1), X[down + i1] * (a - 1) + Y[down + i1] * (b - 1), p);
  return 1.5 * mix(low, high, q);
}
function cloudy(u, v, nx, ny, octaves, s, keep = 0.5) {
  let sum = 0;
  let size = 1;
  let all = 0;
  for (let o = 0; o < octaves; o++) {
    sum += size * noise(u, v, nx << o, ny << o, s + o);
    all += size;
    size *= keep;
  }
  return sum / all;
}
/** Distance to the nearest and second nearest scattered points, and which cell won. */
const cell = { near: 0, next: 0, id: 0 };
function cells(u, v, n, m, s, wild = 1) {
  const x = u * n;
  const y = v * m;
  const i = floor(x);
  const j = floor(y);
  const g = gridFor(n, m, s, 1);
  let near = 9;
  let next = 9;
  let id = 0;
  for (let dj = -1; dj <= 1; dj++) {
    for (let di = -1; di <= 1; di++) {
      const k = wrap(j + dj, m) * n + wrap(i + di, n);
      const px = i + di + 0.5 + g.x[k] * wild - x;
      const py = j + dj + 0.5 + g.y[k] * wild - y;
      const d = px * px + py * py;
      if (d < near) {
        next = near;
        near = d;
        id = g.id[k];
      } else if (d < next) next = d;
    }
  }
  cell.near = sqrt(near);
  cell.next = sqrt(next);
  cell.id = id;
  return cell;
}

// Each pattern fills out: r, g, b (colour, times the material's own), h (height 0 to 1) and
// q (roughness, times the material's own). `deep` is how tall the relief is, in shares of a tile.
const out = { r: 1, g: 1, b: 1, h: 0.5, q: 1 };
const grey = (c, h, q) => {
  out.r = out.g = out.b = c;
  out.h = h;
  out.q = q;
};
const tint = (r, g, b, h, q) => {
  out.r = r;
  out.g = g;
  out.b = b;
  out.h = h;
  out.q = q;
};

const PATTERNS = {
  smooth: { deep: 0.0003, at: (u, v) => {
    const n = cloudy(u, v, 6, 6, 4, 3);
    grey(1 + n * 0.02, 0.5 + n * 0.3, 1 + n * 0.12);
  } },
  polished: { deep: 0.0006, at: (u, v) => {
    const n = cloudy(u, v, 5, 5, 4, 5);
    const scratch = step(0.72, 0.95, noise(u, v, 3, 240, 8)) * step(0, 0.5, noise(u, v, 5, 7, 9));
    grey(1 + n * 0.05, 0.5 + n * 0.2 - scratch * 0.3, 1 + n * 0.25 + scratch * 0.7);
  } },
  brushed: { deep: 0.0012, at: (u, v) => {
    const line = noise(u, v, 4, 256, 2) * 0.6 + noise(u, v, 9, 170, 3) * 0.4;
    const smear = cloudy(u, v, 4, 4, 4, 11);
    grey(1 + line * 0.07 + smear * 0.06, 0.5 + line * 0.5, 1 + line * 0.25 + smear * 0.3);
  } },
  cast: { deep: 0.006, at: (u, v) => {
    const n = cloudy(u, v, 24, 24, 4, 4);
    const big = cloudy(u, v, 4, 4, 4, 14);
    const pit = step(0.32, 0.1, cells(u, v, 28, 28, 6).near) * step(0.6, 0.9, cell.id);
    grey(1 + big * 0.16 + n * 0.08 - pit * 0.35, 0.55 + n * 0.35 - pit * 0.5, 1 + big * 0.2 + n * 0.12 + pit * 0.3);
  } },
  rust: { deep: 0.012, at: (u, v) => {
    const big = cloudy(u, v, 4, 4, 6, 21);
    const n = cloudy(u, v, 22, 22, 4, 27);
    const flake = step(-0.05, 0.3, big + n * 0.35);
    const pit = step(0.4, 0.05, cells(u, v, 34, 34, 22).near) * 0.5;
    tint(mix(0.75, 1.55, flake) * (1 + n * 0.25), mix(0.62, 1.5, flake) * (1 + n * 0.2), mix(0.6, 1.1, flake), 0.4 + flake * 0.35 + n * 0.25 - pit * 0.3, 1 + n * 0.08);
  } },
  wood: { deep: 0.0011, at: (u, v) => {
    // Rings of a tree cut lengthwise: long bands that wander, with pores and the odd knot.
    const x = u;
    let y = v;
    let knot = 0;
    for (const [ku, kv, r] of [[0.27, 0.31, 0.028], [0.71, 0.78, 0.02]]) {
      const dx = (wrap((u - ku + 0.5) * 1e6, 1e6) / 1e6 - 0.5) * 0.45;
      const dy = wrap((v - kv + 0.5) * 1e6, 1e6) / 1e6 - 0.5;
      const d = sqrt(dx * dx + dy * dy);
      const near = Math.exp(-(d * d) / (r * r * 5));
      y += near * dy * 1.6;
      knot = max(knot, step(r, r * 0.45, d));
    }
    const bend = noise(x, y, 1, 3, 31) * 0.32 + noise(x, y, 2, 6, 32) * 0.12;
    const ring = y * 11 + bend * 2.2;
    const t = ring - floor(ring);
    const band = step(0, 0.75, t) * step(1, 0.86, t);
    const fibre = noise(x, y, 6, 220, 33) * 0.6 + noise(x, y, 14, 320, 34) * 0.4;
    const pore = step(0.5, 0.85, noise(x, y, 26, 200, 35)) * (1 - band * 0.5);
    const board = 1 + noise(x, y, 2, 2, 36) * 0.09;
    const c = board * (1.1 - band * 0.25 + fibre * 0.13 - pore * 0.28) * (1 - knot * 0.55);
    tint(c, c * (1 - band * 0.05 - knot * 0.1), c * (1 - band * 0.13 - knot * 0.2), 0.6 + fibre * 0.22 - pore * 0.45 - band * 0.08, 1 + pore * 0.3 + fibre * 0.1 - band * 0.1);
  } },
  bark: { deep: 0.07, at: (u, v) => {
    const w = noise(u, v, 4, 8, 41) * 0.05;
    const c = cells(u + w, v + w * 0.5, 4, 14, 42);
    const ridge = step(0.02, 0.35, c.next - c.near);
    const n = cloudy(u, v, 10, 24, 5, 45);
    grey(0.5 + ridge * 0.65 + n * 0.3, ridge * 0.7 + n * 0.22 + 0.1, 1);
  } },
  speckle: { deep: 0.004, at: (u, v) => {
    const c = cells(u, v, 40, 40, 51);
    const n = cloudy(u, v, 14, 14, 4, 52);
    const dot = step(0.45, 0.2, c.near);
    grey(1 + (c.id - 0.5) * 0.3 * dot + n * 0.12, 0.5 + dot * 0.25 + n * 0.25, 1 + n * 0.1);
  } },
  paper: { deep: 0.0016, at: (u, v) => {
    const f = noise(u, v, 90, 60, 61) * 0.5 + noise(u, v, 40, 130, 62) * 0.5;
    const n = cloudy(u, v, 5, 5, 4, 63);
    grey(1 + f * 0.06 + n * 0.05, 0.5 + f * 0.4, 1);
  } },
  concrete: { deep: 0.0035, at: (u, v) => {
    const big = cloudy(u, v, 3, 3, 6, 71);
    const n = cloudy(u, v, 40, 40, 4, 72);
    const hole = cells(u, v, 26, 26, 73);
    const width = 0.06 + max(0, hole.id - 0.8) * 1.1;
    const pit = hole.id > 0.8 ? step(width, width * 0.6, hole.near) : 0;
    const stain = step(0.1, 0.6, cloudy(u, v, 2, 5, 5, 75));
    const crack = step(0.02, 0.004, abs(noise(u, v, 3, 3, 76) + noise(u, v, 11, 11, 77) * 0.25)) * step(0.1, 0.4, noise(u, v, 2, 2, 78));
    const c = 1 + big * 0.2 + n * 0.1 - pit * 0.4 - stain * 0.12 - crack * 0.45;
    tint(c, c * 0.995, c * (0.985 - stain * 0.03), 0.6 + n * 0.16 + big * 0.1 - pit * 0.6 - crack * 0.5, 1 - stain * 0.12);
  } },
  plaster: { deep: 0.004, at: (u, v) => {
    const n = cloudy(u, v, 9, 9, 5, 81);
    const fine = noise(u, v, 90, 90, 82);
    grey(1 + n * 0.05 + fine * 0.025, 0.5 + n * 0.4 + fine * 0.12, 1);
  } },
  brick: { deep: 0.011, at: (u, v) => {
    // One tile holds four bricks across and twelve rows.
    const row = floor(v * 12);
    const x = u * 4 + (row % 2) * 0.5;
    const col = wrap(floor(x), 4);
    const [bx, by] = [x - floor(x), v * 12 - row];
    const wob = noise(u, v, 30, 40, 91) * 0.012;
    const edge = min(min(bx, 1 - bx) * 0.23, min(by, 1 - by) * 0.077) + wob * 0.25;
    const face = step(0.004, 0.0085, edge);
    const id = hash(col, row, 92);
    const id2 = hash(col, row, 93);
    const n = cloudy(u, v, 30, 44, 5, 94);
    const pit = step(0.3, 0.08, cells(u, v, 44, 60, 95).near) * step(0.75, 0.95, cell.id);
    const mort = 1.35 + n * 0.25;
    const c = 0.82 + id * 0.42 + n * 0.26 - pit * 0.35;
    tint(mix(mort * 1.05, c, face), mix(mort * 1.95, c * (0.86 + id2 * 0.24), face), mix(mort * 2.3, c * (0.84 + id2 * 0.3), face), face * (0.72 + (id - 0.5) * 0.14) + n * 0.12 * (0.5 + face) - pit * 0.3 + 0.08, 1);
  } },
  tile: { deep: 0.004, at: (u, v) => {
    const [x, y] = [u * 4, v * 4];
    const [i, j] = [floor(x), floor(y)];
    const edge = min(min(x - i, 1 - x + i), min(y - j, 1 - y + j));
    const face = step(0.012, 0.03, edge);
    const n = cloudy(u, v, 8, 8, 5, 101);
    const id = hash(wrap(i, 4), wrap(j, 4), 102);
    const c = face * (0.97 + id * 0.06 + n * 0.035) + (1 - face) * (0.42 + n * 0.1);
    grey(c, face * 0.8 + n * 0.02 + (1 - face) * 0.15, mix(6.5, 1 + n * 0.5 + id * 0.3, face));
  } },
  asphalt: { deep: 0.009, at: (u, v) => {
    const c = cells(u, v, 72, 72, 111);
    const stone = step(0.5, 0.18, c.near);
    const id = c.id;
    const big = cloudy(u, v, 3, 3, 5, 112);
    const n = noise(u, v, 130, 130, 113);
    grey(0.78 + stone * (0.15 + id * 0.75) + big * 0.16 + n * 0.14, 0.25 + stone * (0.35 + id * 0.3) + n * 0.1, 1 - stone * id * 0.14);
  } },
  granite: { deep: 0.0008, at: (u, v) => {
    const a = cells(u, v, 46, 46, 121);
    const [ida] = [a.id];
    const b = cells(u + 0.31, v + 0.17, 80, 80, 122);
    const n = cloudy(u, v, 6, 6, 4, 123);
    const dark = b.id > 0.78 ? 0.32 : 1;
    const base = 0.68 + ida * 0.62 + n * 0.12;
    tint(base * dark * (1 + (ida > 0.7 ? 0.09 : 0)), base * dark, base * dark * 0.98, 0.5 + (ida - 0.5) * 0.2, 0.85 + ida * 0.35);
  } },
  marble: { deep: 0.0004, at: (u, v) => {
    const warp = cloudy(u, v, 3, 3, 5, 131) * 0.35;
    const vein = (f, s, w) => 1 - step(0, w * 1.5, abs(noise(u + warp * 0.6, v + warp, f, f, s) + noise(u + warp, v, f * 3, f * 3, s + 1) * 0.2));
    const big = vein(2, 132, 0.1) * step(-0.3, 0.5, noise(u, v, 2, 2, 138));
    const fine = vein(5, 134, 0.05) * 0.6;
    const n = cloudy(u, v, 4, 4, 5, 136);
    const dark = min(1, big * 0.75 + fine * 0.5);
    tint(0.97 + n * 0.05 - dark * 0.6, 0.97 + n * 0.05 - dark * 0.57, 0.97 + n * 0.055 - dark * 0.52, 0.5 - dark * 0.1, 1 + dark * 0.5 + n * 0.3);
  } },
  rock: { deep: 0.085, at: (u, v) => {
    const w = cloudy(u, v, 4, 4, 4, 141) * 0.1;
    const c = cells(u + w, v - w, 5, 6, 142);
    const slab = step(0, 0.25, c.next - c.near);
    const { id } = c;
    const n = cloudy(u + w, v + w, 7, 7, 7, 144, 0.56);
    const layer = sin((v + w * 1.5) * TAU * 9) * 0.05;
    const moss = step(0.15, 0.55, cloudy(u, v, 3, 3, 5, 149)) * 0.35;
    const k = 0.78 + n * 0.42 + slab * 0.16 + (id - 0.5) * 0.22 + layer;
    tint(k * (1 - moss * 0.25), k * (1 + moss * 0.02), k * (1 - moss * 0.45), 0.35 + slab * 0.22 + n * 0.5 + id * 0.12 + layer, 1);
  } },
  gravel: { deep: 0.055, at: (u, v) => {
    const a = cells(u, v, 17, 17, 151);
    const [d, id, gap] = [a.near, a.id, a.next - a.near];
    const b = cells(u, v, 38, 38, 152);
    const small = step(0.5, 0.15, b.near) * 0.35;
    const stone = step(0.03, 0.22, gap) * step(0.75, 0.3, d);
    const n = cloudy(u, v, 30, 30, 4, 153);
    const c = mix(0.42 + small * b.id, 0.62 + id * 0.72, stone) + n * 0.16;
    tint(c * (1 + (id - 0.5) * 0.12), c, c * (1 - (id - 0.5) * 0.14), max(small * 0.6, stone * (0.55 + (1 - d) * 0.45)) + n * 0.06, 1);
  } },
  sand: { deep: 0.022, at: (u, v) => {
    const bend = cloudy(u, v, 3, 3, 3, 161) * 0.9;
    const t = v * 13 + bend * 1.6 + noise(u, v, 5, 4, 162) * 0.35;
    const w = t - floor(t);
    const ripple = w < 0.68 ? step(0, 0.68, w) : step(1, 0.68, w);
    const grain = noise(u, v, 256, 256, 163);
    const n = cloudy(u, v, 6, 6, 4, 164);
    const c = 0.93 + ripple * 0.09 + grain * 0.13 + n * 0.07;
    tint(c, c * 0.995, c * 0.98, ripple * 0.6 + n * 0.16 + grain * 0.05 + 0.1, 1);
  } },
  soil: { deep: 0.045, at: (u, v) => {
    const n = cloudy(u, v, 7, 7, 7, 171, 0.6);
    const c = cells(u, v, 24, 24, 172);
    const lump = step(0.6, 0.1, c.near) * c.id;
    const pebble = c.id > 0.93 ? step(0.3, 0.22, c.near) : 0;
    const k = 0.72 + n * 0.5 + lump * 0.3;
    tint(mix(k, 1.7, pebble), mix(k * 0.98, 1.9, pebble), mix(k * 0.95, 2.2, pebble), 0.4 + n * 0.4 + lump * 0.25, 1 - pebble * 0.2);
  } },
  grass: { deep: 0.05, at: (u, v) => {
    // Turf seen from above: tangled blades over dark ground.
    let top = 0;
    let shade = 0;
    for (let k = 0; k < 4; k++) {
      const a = k * 0.8 + 0.3;
      const [x, y] = [u + noise(u, v, 9, 9, 181 + k) * 0.03, v + noise(u, v, 9, 9, 186 + k) * 0.03];
      const [f, g] = k % 2 ? [120, 22] : [24, 110];
      const b = noise(x + a, y, f, g, 190 + k) * 0.5 + 0.5;
      if (b + k * 0.03 > top) [top, shade] = [b + k * 0.03, k];
    }
    const n = cloudy(u, v, 4, 4, 5, 195);
    const dry = step(0.15, 0.6, cloudy(u, v, 5, 5, 4, 196)) * 0.55;
    const c = 0.38 + top * 0.85 + n * 0.22 + shade * 0.03;
    tint(c * (1 + dry * 0.65), c * (1 + dry * 0.22), c * (0.92 + dry * 0.15), top * 0.8 + n * 0.15, 1);
  } },
  snow: { deep: 0.03, at: (u, v) => {
    const n = cloudy(u, v, 4, 4, 5, 201, 0.42);
    const grain = noise(u, v, 256, 256, 203);
    const c = 1 + n * 0.03 + grain * 0.025;
    tint(c * 0.995, c, c * 1.005, 0.5 + n * 0.5 + grain * 0.02, 1 + grain * 0.14);
  } },
  ice: { deep: 0.004, at: (u, v) => {
    const w = cloudy(u, v, 4, 4, 4, 211) * 0.12;
    const line = (f, s, t) => step(t, 0, abs(noise(u + w, v - w, f, f, s)));
    const crack = max(line(3, 212, 0.012), line(6, 213, 0.014) * 0.6, line(11, 214, 0.02) * 0.3);
    const n = cloudy(u, v, 3, 3, 6, 215);
    const c = 0.93 + n * 0.1 + crack * 0.25;
    tint(c * 0.97, c, c * 1.02, 0.5 + n * 0.3 - crack * 0.25, 1 + crack * 4 + step(0.1, 0.6, n) * 2.5);
  } },
  leather: { deep: 0.018, at: (u, v) => {
    const w = noise(u, v, 12, 12, 221) * 0.012;
    const c = cells(u + w, v + w, 34, 34, 222);
    const pebble = step(0.02, 0.28, c.next - c.near);
    const n = cloudy(u, v, 5, 5, 5, 224);
    grey(0.74 + pebble * 0.3 + n * 0.15 + (c.id - 0.5) * 0.06, pebble * 0.75 + n * 0.12 + 0.1, 1.18 - pebble * 0.2 + n * 0.14);
  } },
  weave: { deep: 0.035, at: (u, v) => {
    const N = 20;
    const [x, y] = [u * N, v * N];
    const over = (floor(x) + floor(y)) % 2 === 0;
    const [a, b] = [x - floor(x) - 0.5, y - floor(y) - 0.5];
    const thread = over ? sqrt(max(0, 1 - 4 * a * a)) * cos(b * 2.6) : sqrt(max(0, 1 - 4 * b * b)) * cos(a * 2.6);
    const fuzz = noise(u, v, 180, 180, 231);
    const n = cloudy(u, v, 4, 4, 3, 232);
    grey(0.62 + thread * 0.48 + fuzz * 0.09 + n * 0.05, thread * 0.85 + fuzz * 0.06 + 0.05, 1);
  } },
};

export const patternNames = Object.keys(PATTERNS);
const byte = (v) => (v <= 0 ? 0 : v >= 255 ? 255 : v + 0.5) | 0;
const made = new Map();

/**
 * Grows one pattern. `color` holds the colour relative to the material (128 means unchanged) and
 * height; `detail` holds the surface direction, roughness (128 means unchanged) and shade in gaps.
 */
export function growPattern(name, size = 512) {
  const key = `${name}@${size}`;
  if (made.has(key)) return made.get(key);
  const p = PATTERNS[name] ?? PATTERNS.smooth;
  const N = size * size;
  const color = new Uint8ClampedArray(N * 4);
  const detail = new Uint8ClampedArray(N * 4);
  const high = new Float32Array(N);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      p.at((x + 0.5) / size, (y + 0.5) / size);
      color[i * 4] = byte(out.r * 128);
      color[i * 4 + 1] = byte(out.g * 128);
      color[i * 4 + 2] = byte(out.b * 128);
      color[i * 4 + 3] = byte(out.h * 255);
      detail[i * 4 + 2] = byte(out.q * 128);
      high[i] = min(1, max(0, out.h));
    }
  }
  grids.fill(undefined); // they can take tens of megabytes
  const soft = blur(high, size, max(2, size >> 6));
  const slope = p.deep * size * 0.5;
  for (let y = 0; y < size; y++) {
    const [up, down] = [wrap(y - 1, size) * size, wrap(y + 1, size) * size];
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const [l, r] = [wrap(x - 1, size), wrap(x + 1, size)];
      const nx = (high[y * size + l] - high[y * size + r]) * slope;
      const ny = (high[up + x] - high[down + x]) * slope;
      const k = 1 / sqrt(1 + nx * nx + ny * ny);
      detail[i * 4] = byte((nx * k * 0.5 + 0.5) * 255);
      detail[i * 4 + 1] = byte((ny * k * 0.5 + 0.5) * 255);
      detail[i * 4 + 3] = byte(255 * min(1, max(0.25, 1 - (soft[i] - high[i]) * min(1.8, p.deep * 60))));
    }
  }
  const result = { size, color, detail, deep: p.deep };
  made.set(key, result);
  return result;
}

function blur(from, size, r) {
  const pass = (src, along) => {
    const dst = new Float32Array(src.length);
    for (let a = 0; a < size; a++) {
      let sum = 0;
      const at = (b) => (along ? a * size + wrap(b, size) : wrap(b, size) * size + a);
      for (let b = -r; b <= r; b++) sum += src[at(b)];
      for (let b = 0; b < size; b++) {
        dst[at(b)] = sum / (2 * r + 1);
        sum += src[at(b + r + 1)] - src[at(b - r)];
      }
    }
    return dst;
  };
  return pass(pass(from, true), false);
}
