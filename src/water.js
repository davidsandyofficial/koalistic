// The sea. Physics and pictures use the same waves, so boats sit where the water is drawn.

import { cos, sin, sqrt } from './maths.js';

const COUNT = 8;

/** Wave parts for a given height (trough to crest), running roughly along x. Deep-water waves. */
export function makeWaves(height, gravity = 9.81) {
  const waves = [];
  if (!(height > 0)) return waves;
  let long = 14 * sqrt(height) + 4 * height;
  let size = height * 0.21;
  for (let i = 0; i < COUNT; i++) {
    const k = (2 * Math.PI) / long;
    const way = ((i * 2.399963) % 1.6) - 0.8;
    waves.push({ size, kx: k * cos(way), kz: k * sin(way), speed: sqrt(Math.max(0, gravity) * k), shift: i * 1.7 });
    long *= 0.74;
    size *= 0.76;
  }
  return waves;
}

/** How far the surface is above its level at one place and time. */
export function waveAt(waves, x, z, t) {
  let y = 0;
  for (const w of waves) y += w.size * sin(w.kx * x + w.kz * z - w.speed * t + w.shift);
  return y;
}
