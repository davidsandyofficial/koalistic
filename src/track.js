// Follows one thing through a video, so that a game can learn from how it really moved. It
// remembers a small picture of the thing and looks for the best match in every next frame.

const SIDE = 17; // the remembered picture is SIDE x SIDE samples

/** Reads colours around a point, blending between pixels. */
function sample(frame, x, y, reach, into) {
  const { data, width, height } = frame;
  let k = 0;
  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const u = Math.min(width - 1.001, Math.max(0, x + ((i / (SIDE - 1)) * 2 - 1) * reach));
      const v = Math.min(height - 1.001, Math.max(0, y + ((j / (SIDE - 1)) * 2 - 1) * reach));
      const [a, b] = [Math.floor(u), Math.floor(v)];
      const [p, q] = [u - a, v - b];
      const at = (b * width + a) * 4;
      const down = width * 4;
      for (let c = 0; c < 3; c++) into[k++] = (data[at + c] * (1 - p) + data[at + 4 + c] * p) * (1 - q) + (data[at + down + c] * (1 - p) + data[at + down + 4 + c] * p) * q;
    }
  }
  return into;
}
// The middle of the picture counts most, because the corners are background.
const WEIGHT = Float64Array.from({ length: SIDE * SIDE }, (_, k) => {
  const [i, j] = [(k % SIDE) / (SIDE - 1) * 2 - 1, Math.floor(k / SIDE) / (SIDE - 1) * 2 - 1];
  return Math.max(0, 1 - (i * i + j * j) * 0.62);
});
const TOTAL = WEIGHT.reduce((a, b) => a + b, 0) * 3;

/**
 * @param {{ data: Uint8ClampedArray, width: number, height: number }} first the first frame
 * @param {number} x where the thing is, in pixels
 * @param {number} y
 * @param {number} radius about how big it is
 */
export function createTracker(first, x, y, radius) {
  const reach = Math.max(3, radius * 1.25);
  const look = sample(first, x, y, reach, new Float64Array(SIDE * SIDE * 3));
  const now = new Float64Array(look.length);
  let place = { x, y };
  let speed = { x: 0, y: 0 };
  let lost = 0;
  const wrong = (frame, u, v) => {
    sample(frame, u, v, reach, now);
    let sum = 0;
    for (let k = 0, w = 0; k < now.length; k += 3, w++) sum += WEIGHT[w] * ((now[k] - look[k]) ** 2 + (now[k + 1] - look[k + 1]) ** 2 + (now[k + 2] - look[k + 2]) ** 2);
    return Math.sqrt(sum / TOTAL);
  };
  /** Finds the thing in the next frame. `sure` runs from 0 (a guess) to 1 (a perfect match). */
  function next(frame) {
    const guess = { x: place.x + speed.x, y: place.y + speed.y };
    const wide = Math.max(radius * 2.5, Math.hypot(speed.x, speed.y) * 1.2, 8) * (1 + lost);
    let best = [Infinity, guess.x, guess.y];
    // Every place around the guess first, and around the last place in case it stopped or bounced.
    const step = Math.max(1, radius / 3);
    for (const from of [guess, place]) {
      for (let b = -wide; b <= wide; b += step) {
        for (let a = -wide; a <= wide; a += step) {
          const [u, v] = [from.x + a, from.y + b];
          if (u < 0 || v < 0 || u >= frame.width || v >= frame.height) continue;
          const e = wrong(frame, u, v) + (Math.hypot(a, b) / wide) * 1.5;
          if (e < best[0]) best = [e, u, v];
        }
      }
    }
    best[0] = wrong(frame, best[1], best[2]);
    for (let s = step / 2; s > 0.04; s /= 2) {
      for (let again = true; again;) {
        again = false;
        for (const [a, b] of [[s, 0], [-s, 0], [0, s], [0, -s]]) {
          const e = wrong(frame, best[1] + a, best[2] + b);
          if (e < best[0] - 1e-9) {
            best = [e, best[1] + a, best[2] + b];
            again = true;
          }
        }
      }
    }
    const sure = Math.max(0, 1 - best[0] / 60);
    if (sure < 0.25) {
      lost = Math.min(4, lost + 1);
      place = { x: Math.min(frame.width, Math.max(0, guess.x)), y: Math.min(frame.height, Math.max(0, guess.y)) };
      return { ...place, sure };
    }
    lost = 0;
    speed = { x: best[1] - place.x, y: best[2] - place.y };
    place = { x: best[1], y: best[2] };
    // Light changes slowly, so let the remembered picture change slowly too.
    if (sure > 0.7) {
      sample(frame, place.x, place.y, reach, now);
      for (let k = 0; k < look.length; k++) look[k] += (now[k] - look[k]) * 0.05;
    }
    return { ...place, sure };
  }
  return { next };
}

/**
 * Turns pixels into metres and writes the table that `match` reads.
 * @param {{ time: number, x: number, y: number, sure: number }[]} points
 * @param {{ perMetre: number, ground: number, left?: number }} scale pixels in a metre, and where zero is
 */
export function toTable(points, { perMetre, ground, left = points[0].x }) {
  const rows = points.filter((p) => p.sure >= 0.25).map((p) => [p.time - points[0].time, (p.x - left) / perMetre, (ground - p.y) / perMetre].map((v) => Number(v.toFixed(4))).join(','));
  return ['time,x,y', ...rows].join('\n');
}
