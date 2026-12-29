// Finding a way around things. The ground near the traveller is cut into squares, squares
// blocked by fixed bodies are marked, and a flood from the destination shows the way.

const CELL = 0.5;
const MOST = 140; // squares on a side
const DIAGONAL = 1.41421356237;

export function createPaths() {
  // Fixed things rarely move, so floods are kept and shared until they do.
  let stamp = '';
  let blocked = new Map();
  let floods = new Map();

  function stampOf(world) {
    let s = '';
    for (const o of world.bodies) {
      if (o.$fixed && o.$active && !o.$ghost && o.$shape.kind !== 'ground' && o.$shape.kind !== 'terrain') s += `${o.b}:${o.$position};`;
    }
    return s;
  }

  /** Is a person-sized space free here? Checked with rays, from knee to head height. */
  function isBlocked(world, x, y, z, r) {
    const key = `${x},${Math.round(y)},${z},${r}`;
    let hit = blocked.get(key);
    if (hit !== undefined) return hit;
    hit = false;
    const { physics, bodies } = world;
    const [cx, cz] = [x * CELL, z * CELL];
    const solid = (b) => b >= 0 && bodies[b].$fixed && bodies[b].$shape.kind !== 'ground' && bodies[b].$shape.kind !== 'terrain';
    for (const high of [0.35, 1.1]) {
      for (const [dx, dz] of [[1, 0], [0, 1], [0.7071, 0.7071], [0.7071, -0.7071]]) {
        for (const sign of [1, -1]) {
          if (hit) break;
          const from = [cx - sign * dx * r, y + high, cz - sign * dz * r];
          if (solid(physics.ray(bodies, from, [dx * sign, 0, dz * sign], 2 * r).body)) hit = true;
        }
      }
      // A ray that starts inside something reports nothing, so also look down from above.
      const down = physics.ray(bodies, [cx, y + 30, cz], [0, -1, 0], 30 - high);
      if (solid(down.body) && down.distance < 30 - high) {
        const roof = y + 30 - down.distance;
        if (roof < y + 2.2) hit = true;
      }
    }
    blocked.set(key, hit);
    return hit;
  }

  function flood(world, to, r, need) {
    const key = `${Math.round(to[0] / CELL)},${Math.round(to[1])},${Math.round(to[2] / CELL)},${r}`;
    const found = floods.get(key);
    if (found && found.has(need)) return found;
    const start = `${Math.round(to[0] / CELL)},${Math.round(to[2] / CELL)}`;
    const cost = new Map([[start, 0]]);
    // Costs grow slowly, so a few sorted buckets do the work of a heap.
    const buckets = [[start]];
    const put = (c, k) => (buckets[Math.floor(c)] ??= []).push(k);
    const [sx, sz] = start.split(',').map(Number);
    let done = false;
    for (let b = 0; b < buckets.length && !done; b++) {
      for (let q = 0; q < (buckets[b]?.length ?? 0); q++) {
        const k = buckets[b][q];
        const [x, z] = k.split(',').map(Number);
        const c = cost.get(k);
        if (Math.floor(c) !== b) continue;
        if (k === need) done = true;
        for (const [dx, dz, step] of [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, DIAGONAL], [1, -1, DIAGONAL], [-1, 1, DIAGONAL], [-1, -1, DIAGONAL]]) {
          const [nx, nz] = [x + dx, z + dz];
          if (Math.abs(nx - sx) > MOST || Math.abs(nz - sz) > MOST) continue;
          const nk = `${nx},${nz}`;
          const nc = c + step;
          if (nc >= (cost.get(nk) ?? Infinity) - 1e-9) continue;
          if (nk !== need && isBlocked(world, nx, to[1], nz, r)) continue;
          if (step > 1 && (isBlocked(world, x + dx, to[1], z, r) || isBlocked(world, x, to[1], z + dz, r))) continue;
          cost.set(nk, nc);
          put(nc, nk);
        }
      }
    }
    if (floods.size > 64) floods.clear();
    floods.set(key, cost);
    return cost;
  }

  return {
    way(world, from, to, r) {
      const now = stampOf(world);
      if (now !== stamp) [stamp, blocked, floods] = [now, new Map(), new Map()];
      const flat = [to[0] - from[0], 0, to[2] - from[2]];
      const far = Math.sqrt(flat[0] * flat[0] + flat[2] * flat[2]);
      if (far < 1e-6) return [0, 0, 0];
      const straight = [flat[0] / far, 0, flat[2] / far];
      if (far < CELL) return straight;
      const [x, z] = [Math.round(from[0] / CELL), Math.round(from[2] / CELL)];
      const here = `${x},${z}`;
      const cost = flood(world, to, r, here);
      if (!cost.has(here)) return [0, 0, 0];
      let best = cost.get(here);
      let next = null;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          const c = cost.get(`${x + dx},${z + dz}`);
          if (c === undefined || c >= best - 1e-9) continue;
          if (dx && dz && (!cost.has(`${x + dx},${z}`) || !cost.has(`${x},${z + dz}`))) continue;
          best = c;
          next = [x + dx, z + dz];
        }
      }
      if (!next) return straight;
      const go = [next[0] * CELL - from[0], 0, next[1] * CELL - from[2]];
      const l = Math.sqrt(go[0] * go[0] + go[2] * go[2]);
      return l < 1e-9 ? straight : [go[0] / l, 0, go[2] / l];
    },
  };
}
