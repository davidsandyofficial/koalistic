// The sea. Physics and pictures use the same waves, so boats sit where the water is drawn.
// Water in a wave goes round in circles, which heaps it into sharp crests with long flat troughs between them.

import { cos, sin, sqrt } from './maths.js';

const COUNT = 8;
const ROUNDS = 3; // how often to correct the guess of where the water at a place came from (WAVES in shaders.js does the same)

/** Wave parts for a given height (trough to crest), running roughly along x. Deep-water waves. */
export function makeWaves(height, gravity = 9.81) {
  const waves = [];
  if (!(height > 0)) return waves;
  let long = 14 * sqrt(height) + 4 * height;
  let size = height * 0.21;
  let steep = 0;
  for (let i = 0; i < COUNT; i++) {
    const k = (2 * Math.PI) / long;
    const way = ((i * 2.399963) % 1.6) - 0.8;
    waves.push({ size, kx: k * cos(way), kz: k * sin(way), speed: sqrt(Math.max(0, gravity) * k), shift: i * 1.7 });
    steep += size * k;
    long *= 0.74;
    size *= 0.76;
  }
  // The circles are as wide as they are high, unless the waves would then turn over on themselves.
  const round = Math.min(1, 0.85 / steep);
  for (const w of waves) {
    const k = sqrt(w.kx * w.kx + w.kz * w.kz);
    w.px = (round * w.size * w.kx) / k;
    w.pz = (round * w.size * w.kz) / k;
  }
  return waves;
}

/** Where the water that is now at a place would be if the sea were still. */
function from(waves, x, z, t) {
  let [u, v] = [x, z];
  for (let n = 0; n < ROUNDS; n++) {
    let [a, b] = [0, 0];
    for (const w of waves) {
      const c = cos(w.kx * u + w.kz * v - w.speed * t + w.shift);
      a += w.px * c;
      b += w.pz * c;
    }
    [u, v] = [x - a, z - b];
  }
  return [u, v];
}

/** How far the surface is above its level at one place and time. */
export function waveAt(waves, x, z, t) {
  if (!waves.length) return 0;
  const [u, v] = from(waves, x, z, t);
  let y = 0;
  for (const w of waves) y += w.size * sin(w.kx * u + w.kz * v - w.speed * t + w.shift);
  return y;
}

/** The height of the surface, its slope, and how much the water is squeezed together there. */
export function seaAt(waves, x, z, t) {
  if (!waves.length) return { y: 0, sx: 0, sz: 0, fold: 0 };
  const [u, v] = from(waves, x, z, t);
  let [y, gx, gz, xx, zz, xz] = [0, 0, 0, 1, 1, 0];
  for (const w of waves) {
    const a = w.kx * u + w.kz * v - w.speed * t + w.shift;
    const [s, c] = [sin(a), cos(a)];
    y += w.size * s;
    gx += w.size * w.kx * c;
    gz += w.size * w.kz * c;
    xx -= w.px * w.kx * s;
    zz -= w.pz * w.kz * s;
    xz -= w.px * w.kz * s;
  }
  const d = xx * zz - xz * xz;
  const k = 1 / Math.max(0.15, d);
  return { y, sx: (zz * gx - xz * gz) * k, sz: (xx * gz - xz * gx) * k, fold: 1 - d };
}

// Only pictures use the two functions below, so they don't have to give the same bits everywhere.

/**
 * Where waves break. The share of the sea that is white for a wind was measured from ships:
 * 3.84e-6 U^3.41 (Monahan and O'Muircheartaigh, 1980). Water breaks where it is squeezed the most,
 * so this finds how hard a squeeze leaves that share of it white.
 */
export function whitecaps(waves, wind, gravity = 9.81) {
  if (!waves.length) return { from: 9, to: 10 };
  let spread = 0;
  let steep = 0;
  for (const w of waves) {
    const q = w.px * w.kx + w.pz * w.kz;
    spread += (q * q) / 2;
    steep += w.size * 2.6;
  }
  // Waves this high have had at least some wind behind them.
  const blow = Math.max(wind, 0.75 * sqrt((Math.max(0, gravity) * steep) / 1.7));
  const share = Math.min(0.4, 3.84e-6 * blow ** 3.41);
  // The squeeze that is passed that seldom, if squeezes are spread like a bell curve (Abramowitz and Stegun 26.2.23).
  // Foam also lies where waves broke a moment ago, so fewer waves break than the white share: 0.458 and 0.785 allow for that.
  const q = sqrt(-2 * Math.log(Math.min(0.45, 0.458 * share ** 0.785)));
  const z = q - (2.30753 + 0.27061 * q) / (1 + 0.99229 * q + 0.04481 * q * q);
  const wide = sqrt(spread);
  return { from: (z - 0.25) * wide, to: (z + 0.45) * wide };
}

/** How white the sea is at a place, from 0 to 1. Foam stays where a crest broke while the crest runs on. */
export function foamAt(waves, caps, x, z, t) {
  if (!waves.length) return 0;
  const [u, v] = from(waves, x, z, t);
  let white = 0;
  for (let n = 0; n < 4; n++) {
    let [xx, zz, xz] = [1, 1, 0];
    for (const w of waves) {
      const s = sin(w.kx * u + w.kz * v - w.speed * (t - n * 0.55) + w.shift);
      xx -= w.px * w.kx * s;
      zz -= w.pz * w.kz * s;
      xz -= w.px * w.kz * s;
    }
    const k = Math.min(1, Math.max(0, (1 - xx * zz + xz * xz - caps.from) / (caps.to - caps.from)));
    white = Math.max(white, k * k * (3 - 2 * k) * (1 - n * 0.24));
  }
  return white;
}
