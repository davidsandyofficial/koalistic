// Finds the bounce and the gravity that best explain a filmed drop, away from the page.
import { fit, readTable } from '../src/fit.js';

self.onmessage = ({ data: { text, radius } }) => {
  try {
    const table = readTable(text);
    const high = table.y[0];
    const r = Math.min(Math.max(0.005, radius), high * 0.8);
    const source = `game "Drop" sketch
rate 120 Hz
tune BOUNCE = 0.7 in 0.05..0.97
tune PULL = 9.81 m/s^2 in 5 m/s^2..16 m/s^2
tune START = 0 m/s in -3 m/s..3 m/s
material Mystery { like = rubber; bounce = BOUNCE }
world { gravity = PULL }
body Floor { shape = ground(); material = Mystery; fixed = true }
body Ball { shape = sphere(${r.toFixed(4)} m); material = Mystery; position = vec3(0, ${high.toFixed(4)} m, 0); velocity = vec3(0, START, 0) }
match "video" { y = Ball.position.y }
`;
    if (!(Math.min(...table.y) < high * 0.6)) throw new Error('This doesn\'t look like a drop: the thing never gets close to the ground. Check that the ground line is under it.');
    self.postMessage(fit(source, new Map([['video', table]]), { tries: 420 }));
  } catch (e) {
    self.postMessage({ failed: e.message });
  }
};
