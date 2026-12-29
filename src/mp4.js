// Writes MP4 files: one stretch of pictures and one of sound, already packed by the browser.
// ISO/IEC 14496-12 describes the boxes, and 14496-14, 14496-15, the VP9 binding and the Opus binding what is in them.

const bytesOf = (v) => (v instanceof Uint8Array ? v : ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : new Uint8Array(v));
const n = (size) => (...values) => {
  const out = new Uint8Array(values.length * size);
  values.forEach((v, i) => { for (let k = 0; k < size; k++) out[i * size + k] = Math.floor(v / 256 ** (size - 1 - k)) & 255; });
  return out;
};
const [u8, u16, u32] = [n(1), n(2), n(4)];
const text = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
function join(parts) {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
const box = (name, ...parts) => {
  const size = 8 + parts.reduce((s, p) => s + p.length, 0);
  return join([u32(size), text(name), ...parts]);
};
const full = (name, version, flags, ...parts) => box(name, u32(version * 0x1000000 + flags), ...parts);
const STILL = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000); // no turning or stretching

/** Runs of equal values, each with how many there are. */
function runs(values) {
  const out = [];
  for (const v of values) {
    if (out.length && out.at(-1)[1] === v) out.at(-1)[0]++;
    else out.push([1, v]);
  }
  return out;
}

function pictureEntry({ codec, width, height, description }) {
  const head = [u8(0, 0, 0, 0, 0, 0), u16(1), new Uint8Array(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), new Uint8Array(32), u16(24, 0xffff)];
  if (codec.startsWith('avc1')) return box('avc1', ...head, box('avcC', bytesOf(description)), box('colr', text('nclx'), u16(1, 1, 1), u8(0)));
  const [, profile, level, depth] = codec.split('.').map(Number);
  return box('vp09', ...head, full('vpcC', 1, 0, u8(profile, level, (depth << 4) | 2, 1, 1, 1), u16(0)));
}
function soundEntry({ codec, rate, channels, description }) {
  const head = [u8(0, 0, 0, 0, 0, 0), u16(1), new Uint8Array(8), u16(channels, 16, 0, 0), u16(rate, 0)];
  if (codec.startsWith('mp4a')) {
    const about = bytesOf(description);
    const tag = (id, ...parts) => join([u8(id, parts.reduce((s, p) => s + p.length, 0)), ...parts]);
    const how = tag(4, u8(0x40, 0x15, 0, 0, 0), u32(192000, 192000), tag(5, about));
    return box('mp4a', ...head, full('esds', 0, 0, tag(3, u16(1), u8(0), how, tag(6, u8(2)))));
  }
  // The browser may describe Opus the way Ogg files do, with its numbers the other way round.
  const ogg = description && bytesOf(description);
  const skip = ogg?.length >= 19 ? ogg[10] | (ogg[11] << 8) : 312;
  return box('Opus', ...head, box('dOps', u8(0, channels), u16(skip), u32(rate), u16(0), u8(0)));
}

/**
 * @param {{ video: object, audio?: object }} film each with codec, description and samples: { data, duration in microseconds, key }
 * @returns {Uint8Array} the file
 */
export function writeMp4({ video, audio }) {
  const tracks = [{ ...video, scale: 90000, picture: true }, ...(audio?.samples.length ? [{ ...audio, scale: audio.rate, picture: false }] : [])];
  for (const t of tracks) {
    // Rounded from the running total, so that small errors don't add up.
    let [time, was] = [0, 0];
    t.ticks = t.samples.map((s) => {
      time += s.duration;
      const now = Math.round((time * t.scale) / 1e6);
      const d = now - was;
      was = now;
      return d;
    });
    t.total = was;
    t.seconds = was / t.scale;
    t.samples = t.samples.map((s) => ({ ...s, data: bytesOf(s.data) }));
    // Half a second at a time, so that players can read pictures and sound side by side.
    t.chunks = [];
    let long = Infinity;
    t.samples.forEach((s, i) => {
      if (long >= t.scale / 2) {
        t.chunks.push({ track: t, from: i, count: 0, at: t.chunks.length / 2 });
        long = 0;
      }
      t.chunks.at(-1).count++;
      long += t.ticks[i];
    });
  }
  const order = tracks.flatMap((t) => t.chunks).sort((a, b) => a.at - b.at || Number(b.track.picture) - Number(a.track.picture));
  const seconds = Math.max(...tracks.map((t) => t.seconds));
  const index = () => box('moov',
    full('mvhd', 0, 0, u32(0, 0, 1000, Math.round(seconds * 1000), 0x10000), u16(0x100, 0), u32(0, 0), STILL, new Uint8Array(24), u32(tracks.length + 1)),
    ...tracks.map((t, i) => box('trak',
      full('tkhd', 0, 3, u32(0, 0, i + 1, 0, Math.round(t.seconds * 1000), 0, 0), u16(0, 0, t.picture ? 0 : 0x100, 0), STILL, u32((t.width ?? 0) * 65536, (t.height ?? 0) * 65536)),
      box('mdia',
        full('mdhd', 0, 0, u32(0, 0, t.scale, t.total), u16(0x55c4, 0)),
        full('hdlr', 0, 0, u32(0), text(t.picture ? 'vide' : 'soun'), u32(0, 0, 0), text(t.picture ? 'Pictures\0' : 'Sound\0')),
        box('minf',
          t.picture ? full('vmhd', 0, 1, u16(0, 0, 0, 0)) : full('smhd', 0, 0, u16(0, 0)),
          box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
          box('stbl',
            full('stsd', 0, 0, u32(1), t.picture ? pictureEntry(t) : soundEntry(t)),
            (() => {
              const list = runs(t.ticks);
              return full('stts', 0, 0, u32(list.length, ...list.flat()));
            })(),
            ...(t.samples.every((s) => s.key) ? [] : [(() => {
              const keys = t.samples.flatMap((s, k) => (s.key ? [k + 1] : []));
              return full('stss', 0, 0, u32(keys.length, ...keys));
            })()]),
            (() => {
              const list = t.chunks.flatMap((c, k) => (k && t.chunks[k - 1].count === c.count ? [] : [[k + 1, c.count, 1]]));
              return full('stsc', 0, 0, u32(list.length, ...list.flat()));
            })(),
            full('stsz', 0, 0, u32(0, t.samples.length, ...t.samples.map((s) => s.data.length))),
            full('stco', 0, 0, u32(t.chunks.length, ...t.chunks.map((c) => c.place ?? 0)))))))));
  const start = box('ftyp', text('isom'), u32(0x200), text('isomiso2avc1mp41'));
  let at = start.length + index().length + 8;
  const parts = [];
  for (const c of order) {
    c.place = at;
    for (const s of c.track.samples.slice(c.from, c.from + c.count)) {
      parts.push(s.data);
      at += s.data.length;
    }
  }
  return join([start, index(), u32(at - start.length - index().length), text('mdat'), ...parts]);
}
