// Works out how a place sounds: what muffles a sound on its way to the ear, and how long the
// room rings. It only asks the physics questions with rays, so it never changes the game.
//
// Walls follow the mass law of acoustics, corners follow Maekawa's curve for sound that bends
// round an edge, and rooms follow Sabine's formula. Valve's Steam Audio showed how much this
// adds to a game; the sums here are from the textbooks and the code is Koalistic's own.

const OPEN = Object.freeze({ gain: 1, cut: 20000 });
const SPEED = 343; // m/s

/** The share of sound that a surface swallows, by the kind of surface it is. */
const SOAKS = { weave: 0.5, grass: 0.5, snow: 0.65, sand: 0.35, soil: 0.35, gravel: 0.35, leather: 0.3, paper: 0.2, speckle: 0.25, wood: 0.1, bark: 0.25, plaster: 0.06, asphalt: 0.05, brick: 0.04, concrete: 0.03, rock: 0.04, granite: 0.02, marble: 0.02, tile: 0.02, water: 0.02 };

const less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const size = (v) => Math.hypot(v[0], v[1], v[2]);

/** How much of a sound at `at` reaches the ear, and up to which pitch. */
export function muffle(world, ear, at) {
  const { physics, bodies } = world;
  const way = less(at, ear);
  const far = size(way);
  if (far < 0.4) return OPEN;
  const look = (from, dir, most, skip) => physics.ray(bodies, from, dir, most, skip);
  let first = look(ear, way, far - 0.05);
  if (first.body < 0) return OPEN;
  const back = look(at, less(ear, at), far - 0.05);
  if (back.body < 0) {
    // The sound comes from inside the very thing that is in the way.
    first = look(ear, way, far - 0.05, first.body);
    if (first.body < 0) return OPEN;
  }
  const { material } = physics.what(bodies[first.body], first.body);
  const thick = back.body === first.body ? far - first.distance - back.distance : 0.3;
  const heavy = Math.max(0.5, material.density * Math.min(1, Math.max(0.002, thick))); // kg/m^2
  // The mass law: twice the weight or twice the pitch lets half as much through.
  const loss = Math.max(4, 20 * Math.log10(heavy * 500) - 47);
  let best = { gain: 10 ** ((-0.55 * loss) / 20), cut: Math.max(300, 9000 / Math.sqrt(1 + heavy / 12)) };
  // Or it goes over the top or round the side.
  const d = way.map((v) => v / far);
  const flat = Math.hypot(d[0], d[2]) || 1;
  const side = flat > 0.05 ? [-d[2] / flat, 0, d[0] / flat] : [1, 0, 0];
  const up = [side[1] * d[2] - side[2] * d[1], side[2] * d[0] - side[0] * d[2], side[0] * d[1] - side[1] * d[0]];
  const rise = up[1] < 0 ? up.map((v) => -v) : up;
  const mid = first.distance + thick / 2;
  let detour = Infinity;
  for (const off of [0.7, 1.4, 2.4, 4, 7]) {
    for (const [v, s] of [[side, 1], [side, -1], [rise, 1]]) {
      const p = [0, 1, 2].map((k) => ear[k] + d[k] * mid + v[k] * s * off);
      const [a, b] = [size(less(p, ear)), size(less(at, p))];
      if (a + b - far >= detour || look(ear, less(p, ear), a).body >= 0 || look(p, less(at, p), b - 0.05).body >= 0) continue;
      detour = a + b - far;
    }
    if (detour < Infinity) break;
  }
  if (detour < Infinity) {
    const bend = (2 * detour * 500) / SPEED; // the Fresnel number at 500 Hz
    const gain = 10 ** (-(10 * Math.log10(3 + 20 * bend)) / 20);
    if (gain > best.gain) best = { gain, cut: Math.min(14000, Math.max(700, (3 * SPEED) / (detour + 0.02))) };
  }
  return best;
}

const AROUND = Array.from({ length: 20 }, (_, i) => {
  const y = 1 - (2 * (i + 0.5)) / 20;
  const r = Math.sqrt(1 - y * y);
  const a = i * 2.399963;
  return [r * Math.cos(a), y, r * Math.sin(a)];
});

/** How long the place around the ear rings, in seconds, and how loud its echo is, from 0 to 1. */
export function roomAround(world, ear) {
  const { physics, bodies } = world;
  let [soaked, reach, hits] = [0, 0, 0];
  for (const d of AROUND) {
    const { body, distance } = physics.ray(bodies, ear, d, 45);
    if (body < 0) {
      soaked += 1; // it leaves and never comes back
      continue;
    }
    soaked += Math.max(0.05, SOAKS[physics.what(bodies[body], body).material.pattern] ?? 0.05);
    reach += distance;
    hits += 1;
  }
  const share = soaked / AROUND.length;
  const closed = hits / AROUND.length;
  const path = hits ? (1.5 * reach) / hits : 0;
  const rings = (0.161 * path) / (4 * share);
  return { seconds: Math.max(0.1, 1 / (1 / Math.max(1e-3, rings) + 1 / 8)), wet: closed * closed * Math.min(0.6, Math.sqrt(0.02 / share)) };
}
