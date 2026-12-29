import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { look, open } from '../src/agent.js';
import { compile, createSim } from '../src/index.js';
import { endlessAt, landHeight, onRoad, readLand, survey, addSurvey, writeLand } from '../src/land.js';
import { photograph } from '../src/photo.js';
import { landscape } from '../src/shapes.js';
import { evenOut, readHeights } from '../src/survey.js';
import { materialFinder } from '../src/world.js';

const build = (source, options) => {
  const { ok, diagnostics, program } = compile(source, options);
  assert.ok(ok, JSON.stringify(diagnostics, null, 1));
  return program;
};
const codes = (source) => compile(source).diagnostics.map((d) => `${d.line} ${d.code}`);

const DRIVE = `game "Drive" sketch
rate 60 Hz
fn across(z: m) -> m { return 200 m * noise(z / 900 m, 3.7) }
fn road(z: m) -> vec2 m { return vec2(across(z), 20 m * noise(z / 700 m, 8.1)) }
fn hills(x: m, z: m) -> m {
  let d = abs(x - across(z))
  let rise = ease(clamp((d - 60 m) / 900 m, 0, 1))
  return 20 m * noise(z / 700 m, 8.1) + rise * (500 m + 300 m * noise(x / 800 m, z / 800 m, 4))
}
body Land { shape = landscape(hills, 120 m, road, 7 m); material = grass; steep = rock; high = snow; snowline = 400 m; fixed = true }
body Ball { shape = box(1 m, 1 m, 1 m); material = rubber; position = vec3(across(0 m), land_height(across(0 m), 0 m) + 2 m, 0 m) }
state { floor_ = 0 m }
tick { floor_ = land_height(Ball.position.x, Ball.position.z) }
`;

test('a landscape is the same everywhere and every time', () => {
  const L = landscape((x, z) => 100 + 0.2 * x - 0.1 * z, 80);
  const M = landscape((x, z) => 100 + 0.2 * x - 0.1 * z, 80);
  for (const [x, z] of [[0, 0], [1234.5, -9876.5], [-1e6, 2e6]]) assert.equal(landHeight(L, x, z), landHeight(M, x, z));
  // Reading it in another order gives the same heights.
  const a = endlessAt(L, 10.3, 4.1, []);
  endlessAt(M, 900, 900, []);
  assert.deepEqual(a, endlessAt(M, 10.3, 4.1, []));
});

test('erosion cuts into slopes and leaves flat ground alone', () => {
  const flat = landscape(() => 5, 100);
  const slope = landscape((x) => x * 0.8, 100);
  let most = 0;
  for (let i = 0; i < 200; i++) {
    assert.equal(landHeight(flat, i * 7, i * 13), 5);
    most = Math.max(most, Math.abs(landHeight(slope, i * 7, i * 13) - i * 7 * 0.8));
  }
  assert.ok(most > 20, `gullies are only ${most} m deep`);
});

test('land rises and falls without cliffs between remembered points', () => {
  const L = landscape((x, z) => 300 * Math.sin(x / 400) * Math.sin(z / 300), 120);
  let last = endlessAt(L, -20, 3, [])[0];
  for (let x = -20; x < 20; x += 0.05) {
    const h = endlessAt(L, x, 3, [])[0];
    assert.ok(Math.abs(h - last) < 0.4, `a step of ${h - last} m at x = ${x}`);
    last = h;
  }
});

test('the road is flat across, a little higher in the middle, and joins the land', () => {
  const L = landscape((x) => 0.7 * x, 150, () => [0, 0], 7);
  assert.equal(landHeight(L, 0, 50), 0);
  assert.ok(landHeight(L, 3.4, 50) < 0 && landHeight(L, 3.4, 50) > -0.08);
  assert.equal(landHeight(L, 3, 50), landHeight(L, -3, 50));
  assert.equal(onRoad(L, 2, 0), 1);
  assert.equal(onRoad(L, 4, 0), 2);
  assert.equal(onRoad(L, 9, 0), 0);
  let last = 0;
  for (let x = 0; x < 100; x += 0.25) {
    const h = landHeight(L, x, 50);
    assert.ok(Math.abs(h - last) < 0.9, `a step of ${h - last} m at ${x} m from the road`);
    last = h;
  }
});

test('things rest on a landscape, and the game can ask how high it is', () => {
  const sim = createSim(build(DRIVE));
  for (let i = 0; i < 240; i++) sim.step({});
  const gap = sim.state.$Ball[0].$position[1] - sim.state.$floor_;
  assert.ok(Math.abs(gap - 0.5) < 0.03, `the box sits ${gap} m above the land`);
});

test('a landscape game replays exactly', () => {
  const p = build(DRIVE);
  const a = createSim(p, { seed: 4 });
  const b = createSim(p, { seed: 4 });
  for (let i = 0; i < 120; i++) (a.step({}), b.step({}));
  assert.equal(a.hash(), b.hash());
});

test('land has to be shaped by something the graphics card can work out', () => {
  assert.deepEqual(codes(DRIVE.replace('* noise(x / 800 m, z / 800 m, 4))', '* floor_ / 1 m)')), ['8 K306']);
  assert.deepEqual(codes(DRIVE.replace('landscape(hills, 120 m, road, 7 m)', 'landscape(hills, 120 m, across, 7 m)')), ['10 K202']);
});

test('real heights survive being packed, and carry their credit', async () => {
  const heights = Float32Array.from({ length: 30 * 20 }, (_, i) => 100 + 50 * Math.sin(i / 7) + i);
  const file = await writeLand({ cols: 30, rows: 20, cell: 5, heights, credit: 'Someone, CC BY 4.0' });
  const back = await readLand(file.buffer);
  assert.equal(back.credit, 'Someone, CC BY 4.0');
  assert.deepEqual([back.cols, back.rows, back.cell], [30, 20, 5]);
  heights.forEach((h, i) => assert.ok(Math.abs(h - back.heights[i]) < 0.02));
  addSurvey('test.land', back);
  assert.ok(survey('test.land', 0, 0) > 100);
  // Past the edge the land turns back on itself, so there is no drop.
  const edge = (29 / 2) * 5;
  assert.ok(Math.abs(survey('test.land', edge - 0.01, 0) - survey('test.land', edge + 0.01, 0)) < 0.1);
  await assert.rejects(readLand(new TextEncoder().encode('hello').buffer), /not a .land file/);
});

test('starting values can only ask about land declared above them', () => {
  const lines = DRIVE.split('\n');
  const swapped = [...lines.slice(0, 9), lines[10], lines[9], ...lines.slice(11)].join('\n');
  assert.deepEqual(codes(swapped), ['10 K303']);
  const helped = (body) => body.replace('body Ball', 'fn on(x: m) -> vec3 m { return vec3(x, land_height(x, 0 m) + 2 m, 0 m) }\nbody Ball').replace(/position = .*\}/, 'position = on(5 m) }');
  build(helped(DRIVE));
});

test('a game can read where its wheels are, and draw its own', () => {
  const p = build(`game "Cart" sketch
rate 60 Hz
input { move: stick }
body Floor { shape = ground(); material = asphalt; fixed = true }
body Cart { shape = box(1.6 m, 0.5 m, 3 m); material = steel; mass = 900 kg; position = vec3(0, 0.75 m, 0) }
joint Wheel[4] = wheel(Cart, vec3((mod(index, 2) * 2 - 1) * 0.8 m, -0.2 m, if index < 2 then -1 m else 1 m), 0.3 m, 0.2 m, 40000 N/m, 3500 N*s/m)
state { far = 0 m }
tick {
  steer(Wheel[0], 0.5 rad)
  for w in Wheel { drive(w, 60 N*m) }
  far = length(Wheel[3].position - Cart.position)
}
view { for w in Wheel { place(sphere(0.3 m), rubber, w.position, w.facing) } }
`);
  const sim = createSim(p);
  for (let i = 0; i < 200; i++) sim.step({});
  const { pieces } = sim.scene();
  const drawn = pieces.filter((q) => q.shape.kind === 'sphere');
  assert.equal(drawn.length, 4);
  for (const q of drawn) assert.ok(Math.abs(q.position[1] - 0.3) < 0.02, `a hub is ${q.position[1]} m up`);
  // The game's own wheels land where the automatic ones are drawn.
  const auto = pieces.filter((q) => q.shape.kind === 'cylinder' && q.material === 'rubber');
  auto.forEach((q, i) => q.position.forEach((v, k) => assert.ok(Math.abs(v - drawn[i].position[k]) < 1e-9)));
  assert.ok(sim.state.$far > 1.2 && sim.state.$far < 1.6);
});

// Made by another program (tifffile), packed with LZW and stored as fractions a byte at a time.
const TIFF = 'SUkqAAgAAAAQAAABBAABAAAAEgAAAAEBBAABAAAADgAAAAIBAwABAAAAIAAAAAMBAwABAAAABQAAAAYBAwABAAAAAQAAABEBBAABAAAAMAEAABUBAwABAAAAAQAAABYBBAABAAAADgAAABcBBAABAAAA1gEAABoBBQABAAAAzgAAABsBBQABAAAA1gAAACgBAwABAAAAAQAAAD0BAwABAAAAAwAAAFMBAwABAAAAAwAAAA6DDAADAAAA3gAAAIKEDAAGAAAA9gAAAAAAAAABAAAAAQAAAAEAAAABAAAAAAAAAAAAFEAAAAAAAAAUQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIBPMkEAAAAAeHRTQQAAAAAAAAAAAAAAAAAAAAAAAIAQgBA4JBYNA0MBgMBAGAH+/H2+X0+X2/X+AAGBSIi2mdk4eCOR1erS8yXIjk0zXStEiPWiR36Kw6mQSTWEK1sRnQ9Tk34FB6BBEXCoZDohEopFowBR/HI9IJFJJNKJVLJdMJlNJtOJ1PJ9QbAkKJDYfEYnFYvGR1To/IZHJZPKZXLZfMZnNZvOZ3PZ/YIOlbHRrNSbSBRrbKhb6ncqtdazeK5e6/foOmsDZaRaKWMMRbqlcardKxd63eq9fcpBE/l6PZ6VGRXnajcKpc6vdq1ea7fNTBlJrMHmoyJtlitBtsdpN1ktRvVTwMzrwKIeLn9rjdHucjp4GAYJF7ArqJ3gA/eD0g5HAYTh4Iy/xuvdA4/wsjjNkNNvPJ37AswMAoBAEhx/H66LCguRYSB29gRhINTrMYlplBG+hHCaETSt2nz9oK8CDlwAwBgE8kCH21zCgkIp1QW9oSCuIDaQiTw0wo+omkIdbltPDkOqAXoBxFAR/n8fyjuEAoGmLFcGRca4jsW0MZxrCxCFMA7tp6Ia/Q8ghgSBEaBwIfsCyOBEVRZBormuV5wuOlkpQrG5THCKL8m/LSwS4gZhS/IUiH4fqIOkQczyZNRXjDNxIzhG0qzpOyAg';

test('height files from other programs can be read', () => {
  const tiff = readHeights(Buffer.from(TIFF, 'base64'), 'tiny.tif');
  assert.deepEqual([tiff.cols, tiff.rows, tiff.dx, tiff.dz], [18, 14, 5, 5]);
  tiff.heights.forEach((h, i) => assert.ok(Math.abs(h - (100 + 10 * Math.sin((i % 18) / 3) + Math.floor(i / 18) * 2.5)) < 1e-4));
  const grid = readHeights(Buffer.from('ncols 4\nnrows 4\nxllcorner 0\nyllcorner 0\ncellsize 10\nNODATA_value -9999\n1 2 3 4\n2 -9999 4 5\n3 4 5 6\n4 5 6 7\n'), 'a.asc');
  assert.equal(grid.heights[5], 3, 'a hole is filled from around it');
  const tile = Buffer.alloc(11 * 11 * 2);
  for (let i = 0; i < 121; i++) tile.writeInt16BE(i, i * 2);
  const hgt = readHeights(tile, 'S44E169.hgt');
  assert.ok(hgt.dx < hgt.dz && Math.abs(hgt.dx / hgt.dz - Math.cos((43.5 * Math.PI) / 180)) < 0.001, 'degrees get narrower away from the equator');
  assert.throws(() => readHeights(Buffer.from('hello there'), 'a.txt'), /GeoTIFF/);
});

test('heights are spaced evenly, in square cells', () => {
  const heights = Float32Array.from({ length: 40 * 30 }, (_, i) => (i % 40) * 3 + Math.floor(i / 40) * 8);
  const land = evenOut({ cols: 40, rows: 30, dx: 3, dz: 8, heights }, { cell: 10 });
  assert.equal(land.cell, 10);
  // The slope is one metre up for every metre along, both ways.
  const at = (i, j) => land.heights[j * land.cols + i];
  assert.ok(Math.abs(at(5, 5) - at(4, 5) - 10) < 0.01);
  assert.ok(Math.abs(at(5, 6) - at(5, 5) - 10) < 0.01);
});

test('photo mode shows endless land, its road and what grows on it', async () => {
  const p = build(`${DRIVE}fn thick(x: m, z: m) -> num { return 0.9 }
view {
  let z = Ball.position.z
  camera(vec3(across(z) + 1 m, land_height(across(z), z) + 2.5 m, z + 6 m), vec3(across(z - 20 m), land_height(across(z), z) + 1 m, z - 20 m))
  sun(40 deg, 200 deg)
  scatter("tussock", 1 m, thick, "#b0a060")
  scatter("pine", 9 m, thick)
}`);
  const sim = createSim(p);
  for (let i = 0; i < 30; i++) sim.step({});
  const scene = sim.scene();
  assert.deepEqual(scene.scatter.map((s) => s.kind), ['tussock', 'pine']);
  const png = await photograph(scene, materialFinder(p), { width: 32, height: 20, samples: 1 });
  assert.equal(Buffer.from(png).subarray(1, 4).toString(), 'PNG');
});

test('scatter only spreads things it knows', () => {
  const game = (kind) => codes(`${DRIVE}view { scatter("${kind}", 5 m) }`);
  assert.deepEqual(game('pine'), []);
  assert.deepEqual(game('pines'), ['14 K101']);
});

test('the mountain drive can be photographed, with its models, on every core', async () => {
  const folder = fileURLToPath(new URL('../examples', import.meta.url));
  const game = open(readFileSync(new URL('../examples/tussock-pass.koala', import.meta.url), 'utf8'), { folder });
  assert.ok(game.ok);
  const { png } = await look(game, { at: 0.5, width: 64, height: 36, samples: 1 });
  assert.equal(Buffer.from(png).subarray(1, 4).toString(), 'PNG');
  // Glass lets light through, and only the bodywork takes a new colour.
  const parts = Object.fromEntries(game.models.get('coupe.glb').parts.map((p) => [p.look.name, p.look]));
  assert.ok(parts.glass.clear > 0.5 && parts.paint.clear === 0);
  assert.ok(parts.paint.tinted && !parts.chrome.tinted && parts.paint.coat > 0);
});

test('starting again keeps the same land, so nothing has to be worked out or drawn afresh', () => {
  const { program } = compile(`game "Again" sketch
rate 60 Hz
fn hills(x: m, z: m) -> m { return 4 m * noise(x / 90 m, z / 90 m) }
state { deep = 0 }
keep { deep }
body Land { shape = landscape(hills, (20 + deep) * 1 m); material = grass; fixed = true }`);
  const landOf = (kept) => createSim(program, { kept }).state.$Land[0].$shape;
  assert.equal(landOf({}), landOf({}));
  assert.notEqual(landOf({}), landOf({ deep: 5 }));
});

test('the land for graphics cards is asked for once, in loops that no driver can write out', async () => {
  // Windows drivers copy every call and unroll every short loop, and once took minutes over nine copies of the land.
  const { heightCode } = await import('../src/glsl.js');
  const { createScatterText } = await import('../src/scatter.js');
  const { program } = compile(readFileSync(new URL('../examples/tussock-pass.koala', import.meta.url), 'utf8'));
  const shape = createSim(program).state.$Land[0].$shape;
  const about = [{ names: shape.names, depth: shape.depth, width: shape.width }, { surveys: shape.source.surveys, text: shape.source.text }];
  const times = (text, call) => text.split('\n').filter((l) => !/^\s*(float|vec\d) \w+\(/.test(l)).join('\n').split(call).length - 1;
  const text = heightCode(...about);
  assert.equal(times(text, 'height_('), 1);
  assert.match(text, /k < 3 \* uOne/);
  const placing = createScatterText(shape, []);
  assert.equal(times(placing, ' land_('), 1);
});

test('noise is collected and worked out in one loop, except where it depends on other noise', () => {
  const { sites, text } = createSim(build(`game "Lumps" sketch
fn bump(x: m, z: m) -> num { return noise(x / 90 m, z / 90 m) + 0.3 * noise(x / 31 m, z / 31 m, 2) }
fn heap(x: m, z: m) -> num {
  var sum = 0.0
  for i in 0..4 { sum += bump(x + i * 70 m, z) }
  if sum > 0.2 { return sum + noise(x / 20 m, z / 20 m, 7) }
  return sum * ridges(x / 300 m, z / 300 m)
}
fn hills(x: m, z: m) -> m {
  let w = noise(x / 200 m, z / 200 m, 3)
  return 40 m * noise(x / 120 m + w * 0.6, z / 120 m) + 25 m * heap(x, z)
}
body Land {
  shape = landscape(hills, 30 m)
  material = grass
  fixed = true
}
`)).state.$Land[0].$shape.source;
  // Two places for each of four bumps, and one for w. What is bent by w, or comes after the "if", can't be known early.
  assert.deepEqual(sites, { bump: 2, heap: 8, hills: 9 });
  const using = (name) => text.split('\n').find((l) => l.includes(` u_${name}(`));
  assert.ok(!/noise_|ridges_/.test(using('bump')));
  assert.equal(using('heap').match(/noise_|ridges_/g).length, 2);
  assert.match(using('hills'), /l_w = nOut\[at \+ 0\].*noise_\(.*u_heap\(l_x, l_z, at \+ 1\)/);
});
