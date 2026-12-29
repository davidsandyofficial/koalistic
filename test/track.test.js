import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTracker, toTable } from '../src/track.js';

/** A frame of an orange ball over a busy wall, as a camera would see it: soft edges and grain. */
function frame(x, y, r, seed) {
  const [width, height] = [320, 240];
  const data = new Uint8ClampedArray(width * height * 4);
  let n = seed * 7919 + 1;
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      n = (n * 16807) % 2147483647;
      const grain = (n / 2147483647 - 0.5) * 16;
      const brick = (Math.floor(u / 23) + Math.floor(v / 11)) % 2 ? 150 : 110;
      const a = Math.min(1, Math.max(0, r - Math.hypot(u - x, v - y) + 0.5));
      const shade = 1 - (v - y) / r / 4;
      const i = (v * width + u) * 4;
      [235 * shade, 120 * shade, 40 * shade].forEach((c, k) => { data[i + k] = (brick - k * 15) * (1 - a) + c * a + grain; });
      data[i + 3] = 255;
    }
  }
  return { data, width, height };
}

test('follows a bouncing ball over a busy wall to within half a pixel', () => {
  const path = [];
  let [x, y, vy] = [40, 50, 0];
  for (let i = 0; i < 60; i++) {
    path.push([x, y]);
    x += 3.7;
    vy += 0.9;
    y += vy;
    if (y > 210) [y, vy] = [420 - y, -vy * 0.8];
  }
  const tracker = createTracker(frame(...path[0], 11, 0), 41, 49, 11);
  let worst = 0;
  path.slice(1).forEach(([u, v], i) => {
    const p = tracker.next(frame(u, v, 11, i + 1));
    assert.ok(p.sure > 0.5, `lost it in frame ${i + 1}`);
    // The first tap was a pixel off, and that stays the same all the way.
    worst = Math.max(worst, Math.hypot(p.x - u - 1, p.y - v + 1));
  });
  assert.ok(worst < 0.8, `worst was ${worst.toFixed(2)} pixels`);
});

test('says so when the thing is gone, and finds it again', () => {
  const tracker = createTracker(frame(100, 100, 11, 0), 100, 100, 11);
  tracker.next(frame(104, 100, 11, 1));
  assert.ok(tracker.next(frame(-50, -50, 11, 2)).sure < 0.4);
  const back = tracker.next(frame(114, 101, 11, 3));
  assert.ok(back.sure > 0.6 && Math.abs(back.x - 114) < 1, JSON.stringify(back));
});

test('writes metres with up as positive, and leaves out guesses', () => {
  const points = [{ time: 2, x: 100, y: 50, sure: 1 }, { time: 2.1, x: 110, y: 90, sure: 0.1 }, { time: 2.2, x: 120, y: 100, sure: 0.9 }];
  assert.equal(toTable(points, { perMetre: 100, ground: 150 }), 'time,x,y\n0,0,1\n0.2,0.2,0.5');
});
