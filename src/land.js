// Endless land. A game gives the big shapes as a function; this erodes them, lays a road
// through them, and remembers heights near the action. glsl.js holds the same sums for the
// graphics card, so change both together.

const { abs, floor, max, min, sqrt } = Math;

export const CELL = 0.5; // metres between the points that things rest on
const TILE = 16; // cells along a remembered tile

export const hash2 = (x, y) => {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
  return (h ^ (h >>> 15)) >>> 0;
};
/** The cosine of a number of whole turns, close enough for the shape of land. */
const wave = (t) => {
  const u = 4 * abs(t - floor(t) - 0.5) - 1;
  const v = u * u;
  return u * (1.5707903 - v * (0.6458929 - v * (0.0794344 - v * 0.0043331)));
};

let [along, across] = [0, 0];
/** Stripes that run downhill. Leaves the wave in `along` and its partner in `across`. */
function gullies(x, z, sx, sz) {
  const [i, j] = [floor(x), floor(z)];
  let [c, s, w] = [0, 0, 0];
  for (let b = -1; b <= 1; b++) {
    for (let a = -1; a <= 1; a++) {
      const h = hash2(i + a, j + b);
      const dx = x - (i + a + 0.25 + (h & 0xffff) / 131070);
      const dz = z - (j + b + 0.25 + (h >>> 16) / 131070);
      const d = 1 - (dx * dx + dz * dz) * 0.64;
      if (d <= 0) continue;
      const k = d * d * d;
      const p = dx * sx + dz * sz;
      c += k * wave(p);
      s += k * wave(p - 0.25);
      w += k;
    }
  }
  along = c / w;
  across = s / w;
}

export const GULLIES = 8; // sizes of gully, each about half the one before
const REACH = 6; // metres used to measure the slope of the big shapes
/** Carves gullies into a height function, up to about `depth` metres deep. */
export function erode(height, x, z, depth) {
  let h = height(x, z);
  if (depth <= 0) return h;
  let gx = (height(x + REACH, z) - h) / REACH;
  let gz = (height(x, z + REACH) - h) / REACH;
  let a = depth;
  let f = 1 / (depth * 5.5);
  for (let k = 0; k < GULLIES; k++) {
    const l = sqrt(gx * gx + gz * gz) + 1e-6;
    const m = (l * l) / (l * l + 0.09);
    const e = a * m * m * m;
    if (e < 0.004) break;
    const [sx, sz] = [-gz / l, gx / l];
    gullies(x * f + k * 5.13, z * f + k * 9.71, sx, sz);
    h += e * (along - 0.3);
    const d = -e * across * 3.77 * f;
    gx += d * sx;
    gz += d * sz;
    a *= 0.48;
    f *= 1.97;
  }
  return h;
}

/** Distance from the middle of the road at (x, z), and the height of its middle there. */
const at = [0, 0];
export function toRoad(L, x, z) {
  const [cx, cy] = L.route(z);
  const s = (L.route(z + 4)[0] - L.route(z - 4)[0]) / 8;
  at[0] = (x - cx) / sqrt(1 + s * s);
  at[1] = cy;
  return at;
}
export const SHOULDER = 1.6; // metres of gravel on either side
/** The finished land: eroded, with the road cut into it or carried over it. */
export function landHeight(L, x, z) {
  if (!L.route) return erode(L.height, x, z, L.depth);
  const [side, y] = toRoad(L, x, z);
  const d = abs(side);
  if (d > 420) return erode(L.height, x, z, L.depth);
  const half = L.width / 2;
  // Roads are a little higher in the middle, so that rain runs off.
  const crown = y - 0.018 * min(d, half) - 0.05 * max(0, min(d - half, SHOULDER));
  const e = d - half - SHOULDER;
  if (e <= 0) return crown;
  // Near the road the land may only differ a little; further off it does as it likes.
  const room = 0.09 * e + 0.016 * e * e;
  const off = erode(L.height, x, z, L.depth) - crown;
  return crown + off / sqrt(1 + (off * off) / (room * room));
}
/** 1 on the road, 2 on its gravel, 0 elsewhere. */
export function onRoad(L, x, z) {
  if (!L.route) return 0;
  const d = abs(toRoad(L, x, z)[0]) - L.width / 2;
  return d < 0 ? 1 : d < SHOULDER ? 2 : 0;
}

/** Heights in a square of cells around (i, j), with one extra all round for slopes. */
function tileOf(L, i, j) {
  const [ti, tj] = [floor(i / TILE), floor(j / TILE)];
  const key = (ti + 1048576) * 2097152 + tj + 1048576;
  let tile = L.tiles.get(key);
  if (!tile) {
    if (L.tiles.size > 6000) L.tiles.clear();
    const n = TILE + 3;
    const heights = new Float64Array(n * n);
    for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) heights[b * n + a] = landHeight(L, (ti * TILE + a - 1) * CELL, (tj * TILE + b - 1) * CELL);
    L.tiles.set(key, (tile = heights));
  }
  return tile;
}

/** Height and slope of endless land, blended between remembered points. Writes [h, nx, ny, nz]. */
export function endlessAt(L, x, z, out) {
  const [u, v] = [x / CELL, z / CELL];
  const [i, j] = [floor(u), floor(v)];
  const h = tileOf(L, i, j);
  const n = TILE + 3;
  const k = (j - floor(j / TILE) * TILE + 1) * n + (i - floor(i / TILE) * TILE) + 1;
  const [a, b] = [u - i, v - j];
  const [p, q, r, s] = [h[k], h[k + 1], h[k + n], h[k + n + 1]];
  out[0] = a + b <= 1 ? p + (q - p) * a + (r - p) * b : s + (r - s) * (1 - a) + (q - s) * (1 - b);
  const gx = (m) => h[m + 1] - h[m - 1];
  const gz = (m) => h[m + n] - h[m - n];
  const dx = ((gx(k) * (1 - a) + gx(k + 1) * a) * (1 - b) + (gx(k + n) * (1 - a) + gx(k + n + 1) * a) * b) / (2 * CELL);
  const dz = ((gz(k) * (1 - a) + gz(k + 1) * a) * (1 - b) + (gz(k + n) * (1 - a) + gz(k + n + 1) * a) * b) / (2 * CELL);
  const l = sqrt(dx * dx + dz * dz + 1);
  out[1] = -dx / l;
  out[2] = 1 / l;
  out[3] = -dz / l;
  return out;
}

// --- real land, measured from the air ----------------------------------------------------------

const surveys = new Map();
export const addSurvey = (name, data) => surveys.set(name, data);
export const surveyOf = (name) => {
  const s = surveys.get(name);
  if (!s) throw new Error(`the survey "${name}" has not been loaded`);
  return s;
};
const mirror = (v, n) => {
  // Past the edge the land runs back the way it came, so there is never a cliff.
  const m = v - floor(v / (2 * n)) * 2 * n;
  return m <= n ? m : 2 * n - m;
};
/** Height of surveyed land, smoothed between its points. (0, 0) is the middle of the survey. */
export function survey(name, x, z) {
  const s = surveyOf(name);
  const u = mirror(x / s.cell + (s.cols - 1) / 2, s.cols - 1);
  const v = mirror(z / s.cell + (s.rows - 1) / 2, s.rows - 1);
  const [i, j] = [min(s.cols - 2, floor(u)), min(s.rows - 2, floor(v))];
  const [a, b] = [u - i, v - j];
  // Four points each way, with the weights of a smooth curve.
  const bend = (t) => [((1 - t) * (1 - t) * (1 - t)) / 6, (3 * t * t * t - 6 * t * t + 4) / 6, (-3 * t * t * t + 3 * t * t + 3 * t + 1) / 6, (t * t * t) / 6];
  const [wa, wb] = [bend(a), bend(b)];
  let h = 0;
  for (let q = 0; q < 4; q++) {
    const row = min(s.rows - 1, max(0, j + q - 1)) * s.cols;
    for (let p = 0; p < 4; p++) h += wa[p] * wb[q] * s.heights[row + min(s.cols - 1, max(0, i + p - 1))];
  }
  return h;
}

const MAGIC = 'KLAND1\n';
const squeeze = async (bytes, Kind) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new Kind('deflate'))).arrayBuffer());
/** Packs heights into a small file. Heights are kept to 1/65535 of the range. */
export async function writeLand({ cols, rows, cell, heights, credit = '' }) {
  let [low, high] = [Infinity, -Infinity];
  for (const h of heights) [low, high] = [min(low, h), max(high, h)];
  const n = cols * rows;
  const packed = new Uint8Array(n * 2);
  let [left, up] = [0, 0];
  for (let i = 0; i < n; i++) {
    const v = Math.round(((heights[i] - low) / (high - low || 1)) * 65535);
    if (i % cols === 0) left = up;
    const d = (v - left) & 0xffff;
    if (i % cols === 0) up = v;
    left = v;
    packed[i] = d >> 8;
    packed[n + i] = d & 255;
  }
  const head = new TextEncoder().encode(`${MAGIC}${JSON.stringify({ cols, rows, cell, low, high, credit })}\n`);
  const body = await squeeze(packed, CompressionStream);
  const out = new Uint8Array(head.length + body.length);
  out.set(head);
  out.set(body, head.length);
  return out;
}
/** Splits a .land file into what it says about itself and its squeezed heights. */
export function splitLand(buffer) {
  const bytes = new Uint8Array(buffer);
  const text = new TextDecoder().decode(bytes.subarray(0, 2000));
  const end = text.indexOf('\n', MAGIC.length);
  if (!text.startsWith(MAGIC) || end < 0) throw new Error('this is not a .land file. Make one with koalistic survey');
  return { head: JSON.parse(text.slice(MAGIC.length, end)), body: bytes.subarray(new TextEncoder().encode(text.slice(0, end + 1)).length) };
}
/** Turns unsqueezed heights back into metres. */
export function landFrom(head, packed) {
  const { cols, rows, low, high } = head;
  const n = cols * rows;
  if (!(n > 3 && packed.length === n * 2)) throw new Error('this .land file is damaged');
  const heights = new Float32Array(n);
  let [left, up] = [0, 0];
  for (let i = 0; i < n; i++) {
    if (i % cols === 0) left = up;
    const v = (left + (packed[i] << 8) + packed[n + i]) & 0xffff;
    if (i % cols === 0) up = v;
    left = v;
    heights[i] = low + (v / 65535) * (high - low);
  }
  return { ...head, heights };
}
export async function readLand(buffer) {
  const { head, body } = splitLand(buffer);
  return landFrom(head, await squeeze(body, DecompressionStream));
}
