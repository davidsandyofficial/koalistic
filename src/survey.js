// Turns height data measured from the air into the small .land files that survey() reads. It
// understands GeoTIFF, ESRI ASCII grids (.asc) and SRTM tiles (.hgt).

import { inflateSync } from 'node:zlib';

const { min, max, floor, cos, PI, round } = Math;
const METRES = 111320; // in one degree of latitude

/** @returns {{ cols: number, rows: number, dx: number, dz: number, heights: Float32Array }} north first */
export function readHeights(bytes, name) {
  const head = bytes.subarray(0, 4).toString('latin1');
  if (head.startsWith('II') || head.startsWith('MM')) return readTiff(bytes);
  if (/\.hgt$/i.test(name)) return readHgt(bytes, name);
  const text = bytes.subarray(0, 200).toString('latin1');
  if (/^\s*ncols/i.test(text)) return readGrid(bytes.toString('latin1'));
  throw new Error('I can read GeoTIFF (.tif), ESRI ASCII grid (.asc) and SRTM (.hgt) files');
}

const empty = (v, hole) => !Number.isFinite(v) || v === hole || v < -12000 || v > 9500;
function finish(cols, rows, dx, dz, raw, hole) {
  const heights = Float32Array.from(raw);
  let low = Infinity;
  for (const v of heights) if (!empty(v, hole)) low = min(low, v);
  if (low === Infinity) throw new Error('every height in this file is missing');
  // Fill holes from their neighbours, working inwards.
  let left = 0;
  for (let i = 0; i < heights.length; i++) if (empty(heights[i], hole)) [heights[i], left] = [NaN, left + 1];
  for (let pass = 0; left && pass < 400; pass++) {
    const next = [];
    for (let i = 0; i < heights.length; i++) {
      if (!Number.isNaN(heights[i])) continue;
      let [sum, n] = [0, 0];
      const x = i % cols;
      for (const j of [x > 0 ? i - 1 : -1, x < cols - 1 ? i + 1 : -1, i - cols, i + cols]) if (j >= 0 && j < heights.length && !Number.isNaN(heights[j])) [sum, n] = [sum + heights[j], n + 1];
      if (n) next.push([i, sum / n]);
    }
    if (!next.length) break;
    for (const [i, v] of next) heights[i] = v;
    left -= next.length;
  }
  for (let i = 0; i < heights.length; i++) if (Number.isNaN(heights[i])) heights[i] = low;
  return { cols, rows, dx, dz, heights };
}
/** Steps given in degrees become metres, which are shorter from side to side away from the equator. */
const inMetres = (dx, dz, latitude) => (dx < 0.2 && dz < 0.2 ? [dx * METRES * cos((latitude * PI) / 180), dz * METRES] : [dx, dz]);

function readGrid(text) {
  const head = {};
  let at = 0;
  for (;;) {
    const m = /^\s*([a-z_]+)\s+(\S+)[^\n]*\n/i.exec(text.slice(at, at + 200));
    if (!m) break;
    head[m[1].toLowerCase()] = Number(m[2]);
    at += m[0].length;
  }
  const { ncols: cols, nrows: rows } = head;
  const step = head.cellsize ?? head.dx;
  const values = text.slice(at).trim().split(/\s+/).map(Number);
  if (!(cols > 1 && rows > 1 && step > 0) || values.length < cols * rows) throw new Error('this .asc file is cut short or has no size in it');
  const [dx, dz] = inMetres(step, head.dy ?? step, (head.yllcorner ?? head.yllcenter ?? 0) + (step * rows) / 2);
  return finish(cols, rows, dx, dz, values.slice(0, cols * rows), head.nodata_value);
}

function readHgt(bytes, name) {
  const n = round(Math.sqrt(bytes.length / 2));
  if (n * n * 2 !== bytes.length) throw new Error('this .hgt file has an odd size');
  const m = /([NS])(\d+)/i.exec(name);
  const latitude = m ? (Number(m[2]) + (m[1].toUpperCase() === 'N' ? 0.5 : -0.5)) : 0;
  const raw = Array.from({ length: n * n }, (_, i) => bytes.readInt16BE(i * 2));
  const [dx, dz] = inMetres(1 / (n - 1), 1 / (n - 1), latitude);
  return finish(n, n, dx, dz, raw, -32768);
}

function readTiff(b) {
  const little = b[0] === 0x49;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const big = v.getUint16(2, little) === 43;
  const u16 = (o) => v.getUint16(o, little);
  const u32 = (o) => v.getUint32(o, little);
  const u64 = (o) => Number(v.getBigUint64(o, little));
  const tags = new Map();
  const start = big ? u64(8) : u32(4);
  const n = big ? u64(start) : u16(start);
  for (let i = 0; i < n; i++) {
    const o = start + (big ? 8 + i * 20 : 2 + i * 12);
    const [type, count] = [u16(o + 2), big ? u64(o + 4) : u32(o + 4)];
    const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 11: 4, 12: 8, 16: 8 }[type] ?? 1;
    const room = big ? 8 : 4;
    const from = size * count <= room ? o + (big ? 12 : 8) : big ? u64(o + 12) : u32(o + 8);
    const read = { 1: (p) => b[p], 3: u16, 4: u32, 11: (p) => v.getFloat32(p, little), 12: (p) => v.getFloat64(p, little), 16: u64 }[type];
    tags.set(u16(o), type === 2 ? b.subarray(from, from + count - 1).toString('latin1') : read ? Array.from({ length: count }, (_, k) => read(from + k * size)) : []);
  }
  const one = (t, other) => tags.get(t)?.[0] ?? other;
  const [cols, rows] = [one(256), one(257)];
  const bits = one(258, 1);
  const kind = one(339, 1); // whole numbers without a sign, with one, or fractions
  const squeeze = one(259, 1);
  const guess = one(317, 1);
  if (one(277, 1) !== 1) throw new Error('this picture has several colours. I need one with a single band of heights');
  if (![1, 5, 8, 32946].includes(squeeze)) throw new Error(`this GeoTIFF is packed in a way I can't read (${squeeze}). Turn it into a plain one first: gdal_translate -co COMPRESS=DEFLATE in.tif out.tif`);
  const each = bits / 8;
  if (![2, 4, 8].includes(each)) throw new Error(`heights with ${bits} bits are not something I can read`);
  const tiled = tags.has(322);
  const [w, h] = tiled ? [one(322), one(323)] : [cols, one(278, rows)];
  const [offsets, sizes] = tiled ? [tags.get(324), tags.get(325)] : [tags.get(273), tags.get(279)];
  const raw = new Float32Array(cols * rows);
  const across = Math.ceil(cols / w);
  offsets.forEach((from, i) => {
    let d = b.subarray(from, from + sizes[i]);
    if (squeeze === 5) d = unLzw(d, w * h * each);
    else if (squeeze !== 1) d = inflateSync(d);
    const [x0, y0] = [(i % across) * w, floor(i / across) * h];
    const tall = tiled ? h : min(h, rows - y0);
    d = Buffer.from(d);
    const line = w * each;
    let order = little;
    for (let y = 0; y < tall; y++) {
      const o = y * line;
      if (guess === 2) for (let x = 1; x < w; x++) each === 2 ? put16(d, o + x * 2, get16(d, o + x * 2) + get16(d, o + x * 2 - 2)) : put32(d, o + x * 4, get32(d, o + x * 4) + get32(d, o + x * 4 - 4));
      if (guess === 3) {
        // Fractions are stored a byte at a time, the most important bytes first.
        for (let x = 1; x < line; x++) d[o + x] = (d[o + x] + d[o + x - 1]) & 255;
        const row = Buffer.from(d.subarray(o, o + line));
        for (let x = 0; x < w; x++) for (let k = 0; k < each; k++) d[o + x * each + k] = row[k * w + x];
      }
    }
    if (guess === 3) order = false;
    const q = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const read = kind === 3 ? (each === 4 ? (p) => q.getFloat32(p, order) : (p) => q.getFloat64(p, order)) : kind === 2 ? (each === 2 ? (p) => q.getInt16(p, order) : (p) => q.getInt32(p, order)) : each === 2 ? (p) => q.getUint16(p, order) : (p) => q.getUint32(p, order);
    for (let y = 0; y < tall && y0 + y < rows; y++) for (let x = 0; x < w && x0 + x < cols; x++) raw[(y0 + y) * cols + x0 + x] = read((y * w + x) * each);
  });
  function get16(d, o) { return little ? d.readUInt16LE(o) : d.readUInt16BE(o); }
  function put16(d, o, x) { return little ? d.writeUInt16LE(x & 0xffff, o) : d.writeUInt16BE(x & 0xffff, o); }
  function get32(d, o) { return little ? d.readUInt32LE(o) : d.readUInt32BE(o); }
  function put32(d, o, x) { return little ? d.writeUInt32LE(x >>> 0, o) : d.writeUInt32BE(x >>> 0, o); }
  const scale = tags.get(33550) ?? [1, 1];
  const corner = tags.get(33922);
  const [dx, dz] = inMetres(scale[0], scale[1], corner ? corner[4] - (scale[1] * rows) / 2 : 0);
  return finish(cols, rows, dx, dz, raw, Number(tags.get(42113) ?? NaN));
}

/** The LZW packing that TIFF files use: codes grow from 9 to 12 bits, highest bit first. */
function unLzw(d, size) {
  const out = Buffer.alloc(size);
  let n = 0;
  let table = [];
  let bits = 9;
  let last = null;
  let [hold, have, at] = [0, 0, 0];
  const reset = () => {
    table = Array.from({ length: 258 }, (_, i) => (i < 256 ? Buffer.of(i) : null));
    bits = 9;
    last = null;
  };
  reset();
  while (n < size) {
    while (have < bits && at < d.length) [hold, have] = [((hold << 8) | d[at++]) & 0xffffff, have + 8];
    if (have < bits) break;
    const code = (hold >> (have - bits)) & ((1 << bits) - 1);
    have -= bits;
    if (code === 257) break;
    if (code === 256) {
      reset();
      continue;
    }
    const word = table[code] ?? (last ? Buffer.concat([last, last.subarray(0, 1)]) : null);
    if (!word) throw new Error('this GeoTIFF is damaged');
    n += word.copy(out, n);
    if (last) table.push(Buffer.concat([last, word.subarray(0, 1)]));
    last = word;
    bits = table.length >= 2047 ? 12 : table.length >= 1023 ? 11 : table.length >= 511 ? 10 : 9;
  }
  return out;
}

/** Spaces heights evenly in metres, no finer than `cell` and no more than `most` along a side. */
export function evenOut({ cols, rows, dx, dz, heights }, { cell, most = 2048 } = {}) {
  const [wide, long] = [(cols - 1) * dx, (rows - 1) * dz];
  const step = max(cell ?? min(dx, dz), max(wide, long) / (most - 1));
  const [c, r] = [floor(wide / step + 1e-6) + 1, floor(long / step + 1e-6) + 1];
  if (c < 4 || r < 4) throw new Error('there are too few heights here to make land from');
  const out = new Float32Array(c * r);
  // Average over everything that falls in a cell, so that fine data doesn't turn into noise.
  const [nx, nz] = [max(1, round(step / dx)), max(1, round(step / dz))];
  const at = (u, v) => {
    const [i, j] = [min(cols - 2, max(0, floor(u))), min(rows - 2, max(0, floor(v)))];
    const [a, b] = [min(1, max(0, u - i)), min(1, max(0, v - j))];
    const k = j * cols + i;
    return (heights[k] * (1 - a) + heights[k + 1] * a) * (1 - b) + (heights[k + cols] * (1 - a) + heights[k + cols + 1] * a) * b;
  };
  for (let j = 0; j < r; j++) {
    for (let i = 0; i < c; i++) {
      let sum = 0;
      for (let q = 0; q < nz; q++) for (let p = 0; p < nx; p++) sum += at((i * step) / dx + p - (nx - 1) / 2, (j * step) / dz + q - (nz - 1) / 2);
      out[j * c + i] = sum / (nx * nz);
    }
  }
  return { cols: c, rows: r, cell: step, heights: out };
}
