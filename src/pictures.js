// Reads PNG and JPEG pictures, for photographs of models with pictures on them. A browser does this by itself.
import { inflateSync } from 'node:zlib';

/** Turns a picture file into rows of red, green, blue and alpha. Gives null for a kind it can't read. */
export function decodePicture(bytes) {
  try {
    if (bytes[0] === 0x89 && bytes[1] === 0x50) return decodePng(bytes);
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return decodeJpeg(bytes);
  } catch {
    return null; // a damaged file
  }
  return null;
}
export const nameOfKind = (bytes) => (bytes[0] === 0x52 && bytes[8] === 0x57 ? 'WebP' : bytes[0] === 0xff ? 'damaged JPEG' : bytes[0] === 0x89 ? 'interlaced PNG' : 'unusual');

/** Halves a picture until it is no wider or taller than this, and puts it where every core can see it. */
export function shrinkPicture({ width, height, data }, most = 1024) {
  let [w, h, from] = [width, height, data];
  while (w > most || h > most) {
    const [a, b] = [Math.max(1, w >> 1), Math.max(1, h >> 1)];
    const to = new Uint8Array(a * b * 4);
    for (let y = 0; y < b; y++) {
      for (let x = 0; x < a; x++) {
        const [i, right, down] = [(y * 2 * w + x * 2) * 4, w > 1 ? 4 : 0, h > 1 ? w * 4 : 0];
        for (let k = 0; k < 4; k++) to[(y * a + x) * 4 + k] = (from[i + k] + from[i + right + k] + from[i + down + k] + from[i + right + down + k] + 2) >> 2;
      }
    }
    [w, h, from] = [a, b, to];
  }
  const shared = new Uint8Array(new SharedArrayBuffer(w * h * 4));
  shared.set(from);
  return { width: w, height: h, data: shared };
}

// --- PNG ------------------------------------------------------------------------------------------------------

function decodePng(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let head = null;
  let palette = null;
  let clear = null;
  const packed = [];
  for (let at = 8; at + 8 <= bytes.length;) {
    const size = view.getUint32(at);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + size);
    if (type === 'IHDR') head = { width: view.getUint32(at + 8), height: view.getUint32(at + 12), depth: body[8], kind: body[9], laced: body[12] };
    else if (type === 'PLTE') palette = body;
    else if (type === 'tRNS') clear = body;
    else if (type === 'IDAT') packed.push(body);
    else if (type === 'IEND') break;
    at += 12 + size;
  }
  const { width, height, depth, kind, laced } = head;
  if (laced) return null;
  const parts = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[kind];
  const step = Math.max(1, (parts * depth) >> 3);
  const wide = Math.ceil((width * parts * depth) / 8);
  const raw = inflateSync(Buffer.concat(packed));
  const out = new Uint8Array(width * height * 4);
  let above = new Uint8Array(wide);
  for (let y = 0; y < height; y++) {
    const at = y * (wide + 1);
    const way = raw[at];
    const row = raw.subarray(at + 1, at + 1 + wide);
    for (let i = 0; i < wide; i++) {
      const a = i >= step ? row[i - step] : 0;
      const b = above[i];
      const c = i >= step ? above[i - step] : 0;
      if (way === 1) row[i] += a;
      else if (way === 2) row[i] += b;
      else if (way === 3) row[i] += (a + b) >> 1;
      else if (way === 4) {
        const [p, q, r] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
        row[i] += p <= q && p <= r ? a : q <= r ? b : c;
      }
    }
    above = row;
    const get = depth === 8 ? (n) => row[n] : depth === 16 ? (n) => row[n * 2] : (n) => (row[(n * depth) >> 3] >> (8 - depth - ((n * depth) & 7))) & ((1 << depth) - 1);
    const full = depth < 8 && kind === 0 ? 255 / ((1 << depth) - 1) : 1;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (kind === 3) {
        const n = get(x);
        out.set([palette[n * 3], palette[n * 3 + 1], palette[n * 3 + 2], clear?.[n] ?? 255], o);
      } else if (kind === 0 || kind === 4) {
        const v = get(x * parts) * full;
        out.set([v, v, v, kind === 4 ? get(x * 2 + 1) : 255], o);
      } else out.set([get(x * parts), get(x * parts + 1), get(x * parts + 2), kind === 6 ? get(x * 4 + 3) : 255], o);
    }
  }
  return { width, height, data: out };
}

// --- JPEG -----------------------------------------------------------------------------------------------------

const ORDER = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
const WAVES = Float32Array.from({ length: 64 }, (_, i) => Math.cos(((2 * (i >> 3) + 1) * (i & 7) * Math.PI) / 16) * (i & 7 ? 0.5 : Math.SQRT1_2 / 2));

/** Every code of up to 16 bits, looked up at once: how long it is, and what it stands for. */
function codeBook(counts, symbols) {
  const book = new Uint16Array(65536);
  let [code, n] = [0, 0];
  for (let long = 1; long <= 16; long++) {
    for (let k = 0; k < counts[long - 1]; k++) {
      const from = code << (16 - long);
      book.fill((long << 8) | symbols[n], from, from + (1 << (16 - long)));
      code++;
      n++;
    }
    code <<= 1;
  }
  return book;
}

function decodeJpeg(bytes) {
  const u16 = (at) => (bytes[at] << 8) | bytes[at + 1];
  const scales = [];
  const books = { dc: [], ac: [] };
  let frame = null;
  let every = 0;
  let adobe = null;
  let at = 2;
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) { at++; continue; }
    const mark = bytes[at + 1];
    if (mark === 0xff) { at++; continue; }
    if (mark === 0xd9) break;
    if (mark === 0 || mark === 1 || (mark >= 0xd0 && mark <= 0xd8)) { at += 2; continue; }
    const end = at + 2 + u16(at + 2);
    let p = at + 4;
    if (mark === 0xdb) {
      while (p < end) {
        const [wide, id] = [bytes[p] >> 4, bytes[p] & 15];
        p++;
        const table = new Float32Array(64);
        for (let i = 0; i < 64; i++, p += wide ? 2 : 1) table[ORDER[i]] = wide ? u16(p) : bytes[p];
        scales[id] = table;
      }
    } else if (mark === 0xc4) {
      while (p < end) {
        const [ac, id] = [bytes[p] >> 4, bytes[p] & 15];
        const counts = bytes.subarray(p + 1, p + 17);
        const total = counts.reduce((s, v) => s + v, 0);
        books[ac ? 'ac' : 'dc'][id] = codeBook(counts, bytes.subarray(p + 17, p + 17 + total));
        p += 17 + total;
      }
    } else if (mark === 0xc0 || mark === 0xc1 || mark === 0xc2) {
      const [height, width, n] = [u16(p + 1), u16(p + 3), bytes[p + 5]];
      if (bytes[p] !== 8 || !height) return null;
      const parts = Array.from({ length: n }, (_, i) => ({ id: bytes[p + 6 + i * 3], h: bytes[p + 7 + i * 3] >> 4, v: bytes[p + 7 + i * 3] & 15, scale: bytes[p + 8 + i * 3], last: 0 }));
      const [mh, mv] = [Math.max(...parts.map((c) => c.h)), Math.max(...parts.map((c) => c.v))];
      const [across, down] = [Math.ceil(width / (8 * mh)), Math.ceil(height / (8 * mv))];
      for (const c of parts) {
        c.wide = across * c.h;
        c.tall = down * c.v;
        c.own = [Math.ceil(Math.ceil((width * c.h) / mh) / 8), Math.ceil(Math.ceil((height * c.v) / mv) / 8)];
        c.data = new Int16Array(c.wide * c.tall * 64);
      }
      frame = { width, height, parts, mh, mv, across, down, slow: mark === 0xc2 };
    } else if (mark > 0xc2 && mark < 0xd0 && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return null;
    else if (mark === 0xdd) every = u16(p);
    else if (mark === 0xee && String.fromCharCode(...bytes.subarray(p, p + 5)) === 'Adobe') adobe = bytes[p + 11];
    else if (mark === 0xda) {
      const n = bytes[p];
      const list = Array.from({ length: n }, (_, i) => {
        const c = frame.parts.find((q) => q.id === bytes[p + 1 + i * 2]);
        [c.dc, c.ac] = [books.dc[bytes[p + 2 + i * 2] >> 4], books.ac[bytes[p + 2 + i * 2] & 15]];
        return c;
      });
      p += 1 + n * 2;
      at = readScan(bytes, end, frame, list, every, { from: bytes[p], to: bytes[p + 1], high: bytes[p + 2] >> 4, low: bytes[p + 2] & 15 });
      continue;
    }
    at = end;
  }
  if (!frame) return null;
  return paint(frame, scales, adobe);
}

/** One pass over the picture. Slow-loading JPEGs come in several, each adding detail. */
function readScan(bytes, start, frame, list, every, { from, to, high, low }) {
  let at = start;
  let held = 0;
  let bits = 0;
  const peek = () => {
    while (bits < 16) {
      let b = 0;
      if (at < bytes.length) {
        b = bytes[at];
        if (b === 0xff) {
          if (bytes[at + 1] === 0) at += 2;
          else b = 0; // a mark: the rest of this stretch is empty
        } else at++;
      }
      held = ((held << 8) | b) & 0xffffff;
      bits += 8;
    }
    return (held >> (bits - 16)) & 0xffff;
  };
  const code = (book) => {
    const e = book[peek()];
    bits -= e >> 8 || 1;
    return e & 255;
  };
  const take = (n) => {
    if (!n) return 0;
    const v = peek() >> (16 - n);
    bits -= n;
    return v;
  };
  const signed = (n) => {
    const v = take(n);
    return n && v < 1 << (n - 1) ? v - (1 << n) + 1 : v;
  };
  let quiet = 0; // how many more blocks have nothing in them

  const quick = (c, o) => {
    c.last += signed(code(c.dc));
    c.data[o] = c.last;
    for (let k = 1; k < 64; k++) {
      const e = code(c.ac);
      const s = e & 15;
      if (!s) {
        if (e >> 4 < 15) break;
        k += 15;
        continue;
      }
      k += e >> 4;
      c.data[o + ORDER[k & 63]] = signed(s);
    }
  };
  const slow = (c, o) => {
    const { data } = c;
    if (!from) {
      if (high) data[o] |= take(1) << low;
      else {
        c.last += signed(code(c.dc));
        data[o] = c.last * (1 << low);
      }
      return;
    }
    if (!high) {
      if (quiet) return void quiet--;
      for (let k = from; k <= to; k++) {
        const e = code(c.ac);
        const [r, s] = [e >> 4, e & 15];
        if (!s) {
          if (r < 15) {
            quiet = (1 << r) - 1 + take(r);
            break;
          }
          k += 15;
          continue;
        }
        k += r;
        data[o + ORDER[k & 63]] = signed(s) * (1 << low);
      }
      return;
    }
    // Later passes add one more bit to what is there, and may bring new values.
    const one = 1 << low;
    const more = (i) => {
      if (take(1) && !(data[i] & one)) data[i] += data[i] > 0 ? one : -one;
    };
    let k = from;
    if (!quiet) {
      for (; k <= to; k++) {
        const e = code(c.ac);
        let r = e >> 4;
        let fresh = 0;
        if (e & 15) fresh = take(1) ? one : -one;
        else if (r < 15) {
          quiet = (1 << r) + take(r);
          break;
        }
        for (; k <= to; k++) {
          const i = o + ORDER[k];
          if (data[i]) more(i);
          else if (r-- === 0) {
            if (fresh) data[i] = fresh;
            break;
          }
        }
      }
    }
    if (quiet) {
      for (; k <= to; k++) {
        const i = o + ORDER[k];
        if (data[i]) more(i);
      }
      quiet--;
    }
  };
  const block = frame.slow ? slow : quick;

  let count = 0;
  const rest = () => {
    if (!every || ++count % every) return;
    [held, bits, quiet] = [0, 0, 0];
    for (const c of frame.parts) c.last = 0;
    while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd9)) at++;
    if (bytes[at + 1] <= 0xd7) at += 2;
  };
  for (const c of frame.parts) c.last = 0;
  if (list.length === 1) {
    const [c] = list;
    for (let y = 0; y < c.own[1]; y++) for (let x = 0; x < c.own[0]; x++) { block(c, (y * c.wide + x) * 64); rest(); }
  } else {
    for (let y = 0; y < frame.down; y++) {
      for (let x = 0; x < frame.across; x++) {
        for (const c of list) for (let j = 0; j < c.v; j++) for (let i = 0; i < c.h; i++) block(c, ((y * c.v + j) * c.wide + x * c.h + i) * 64);
        rest();
      }
    }
  }
  while (at + 1 < bytes.length && !(bytes[at] === 0xff && bytes[at + 1] !== 0 && !(bytes[at + 1] >= 0xd0 && bytes[at + 1] <= 0xd7))) at++;
  return at;
}

function paint({ width, height, parts, mh, mv }, scales, adobe) {
  const half = new Float32Array(64);
  for (const c of parts) {
    const scale = scales[c.scale];
    c.plain = new Uint8ClampedArray(c.wide * c.tall * 64);
    const long = c.wide * 8;
    for (let b = 0; b < c.wide * c.tall; b++) {
      const o = b * 64;
      const to = Math.floor(b / c.wide) * 8 * long + (b % c.wide) * 8;
      let busy = false;
      for (let i = 1; i < 64; i++) if (c.data[o + i]) { busy = true; break; }
      if (!busy) {
        const v = (c.data[o] * scale[0]) / 8 + 128;
        for (let y = 0; y < 8; y++) c.plain.fill(v, to + y * long, to + y * long + 8);
        continue;
      }
      for (let v = 0; v < 8; v++) {
        for (let x = 0; x < 8; x++) {
          let sum = 0;
          for (let u = 0; u < 8; u++) { const q = c.data[o + v * 8 + u]; if (q) sum += q * scale[v * 8 + u] * WAVES[x * 8 + u]; }
          half[v * 8 + x] = sum;
        }
      }
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
          let sum = 128;
          for (let v = 0; v < 8; v++) sum += half[v * 8 + x] * WAVES[y * 8 + v];
          c.plain[to + y * long + x] = sum;
        }
      }
    }
    c.data = null;
  }
  const out = new Uint8ClampedArray(width * height * 4);
  const get = (c, x, y) => {
    // Colours are often stored at half size, so they are blended back.
    if (c.h === mh && c.v === mv) return c.plain[y * c.wide * 8 + x];
    const [u, v] = [Math.max(0, ((x + 0.5) * c.h) / mh - 0.5), Math.max(0, ((y + 0.5) * c.v) / mv - 0.5)];
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [a, b] = [Math.min(Math.ceil((width * c.h) / mh) - 1, i + 1), Math.min(Math.ceil((height * c.v) / mv) - 1, j + 1)];
    const [p, long] = [c.plain, c.wide * 8];
    const [s, t] = [u - i, v - j];
    return (p[j * long + i] * (1 - s) + p[j * long + a] * s) * (1 - t) + (p[b * long + i] * (1 - s) + p[b * long + a] * s) * t;
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const v = parts.map((c) => get(c, x, y));
      let [r, g, b] = [v[0], v[1] ?? v[0], v[2] ?? v[0]];
      if (parts.length >= 3 && adobe !== 0) [r, g, b] = [v[0] + 1.402 * (v[2] - 128), v[0] - 0.344136 * (v[1] - 128) - 0.714136 * (v[2] - 128), v[0] + 1.772 * (v[1] - 128)];
      if (parts.length === 4) [r, g, b] = [r, g, b].map((q) => (Math.min(255, Math.max(0, q)) * v[3]) / 255); // print colours, stored upside down
      out[o] = r;
      out[o + 1] = g;
      out[o + 2] = b;
      out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
}
