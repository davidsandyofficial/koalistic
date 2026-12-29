// Rain, snow, storms and lightning: what they do to the game, the picture and the sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, createSim } from '../src/index.js';
import { cameraOf } from '../src/scene.js';
import { cloudAt } from '../src/sky.js';
import { describeSound, thunder } from '../src/synth.js';
import { createTracer, materialsOf } from '../src/trace.js';
import { materialFinder } from '../src/world.js';

const build = (source) => {
  const { ok, diagnostics, program } = compile(source);
  assert.ok(ok, JSON.stringify(diagnostics, null, 1));
  return program;
};
const slide = (world) => {
  const sim = createSim(build(`game "Slide" sketch
rate 120 Hz
world { ${world} }
body Road { shape = ground(); material = asphalt; fixed = true }
body Box { shape = box(1 m, 0.4 m, 1 m); material = rubber; position = vec3(0 m, 0.2 m, 0 m); velocity = vec3(8 m/s, 0 m/s, 0 m/s) }
tick {}`));
  for (let i = 0; i < 480; i++) sim.step({});
  return sim.read('Box.position.x');
};

test('wet roads are slippery and snowy ones more so', () => {
  const [dry, wet, white] = [slide('rain = 0'), slide('rain = 1'), slide('snow = 1')];
  assert.ok(wet > dry * 1.25, `dry ${dry} m, wet ${wet} m`);
  assert.ok(white > wet * 1.25, `wet ${wet} m, snow ${white} m`);
  assert.equal(slide('gravity = 9.81 m/s^2'), dry, 'no weather changes nothing');
});

test('a tyre grips less in the rain', () => {
  const stop = (rain) => {
    const sim = createSim(build(`game "Stop" sketch
rate 120 Hz
world { rain = ${rain} }
body Road { shape = ground(); material = asphalt; fixed = true }
body Car { shape = box(1.8 m, 0.6 m, 4 m); material = steel; mass = 1200 kg; position = vec3(0 m, 0.75 m, 0 m); velocity = vec3(0 m/s, 0 m/s, -(20 m/s)) }
joint Wheel[4] = wheel(Car, vec3((mod(index, 2) - 0.5) * 1.6 m, -0.1 m, (floor(index / 2) - 0.5) * 2.6 m), 0.33 m, 0.2 m, 40000 N/m, 4000 N*s/m)
tick { for w in Wheel { brake(w, 2500 N*m) } }`));
    for (let i = 0; i < 900; i++) sim.step({});
    return -sim.read('Car.position.z');
  };
  const [dry, wet] = [stop(0), stop(1)];
  assert.ok(dry > 10 && wet > dry * 1.25, `stops in ${dry} m when dry and ${wet} m when wet`);
});

test('the picture is told about the weather, and rain brings its own clouds', () => {
  const scene = createSim(build(`game "Wet" sketch
rate 60 Hz
world { rain = 0.8 }
body Floor { shape = ground(); material = asphalt; fixed = true }
tick {}
view { clouds(0.1) }`)).scene();
  assert.equal(scene.rain, 0.8);
  assert.equal(scene.snow, 0);
  assert.ok(scene.clouds > 0.8, `clouds ${scene.clouds}`);
});

test('there is cloud where the sky is full and none where it is clear', () => {
  const share = (cover, storm) => {
    let n = 0;
    for (let i = 0; i < 400; i++) if (cloudAt([(i % 20) * 900, 1900, Math.floor(i / 20) * 900], cover, storm, [0, 0], true) > 0.05) n++;
    return n / 400;
  };
  assert.ok(share(0.05, 0) < 0.12 && share(0.95, 1) > 0.8, `${share(0.05, 0)} ${share(0.95, 1)}`);
  assert.ok(share(0.5, 0) > share(0.25, 0));
});

test('a storm is grey down to the horizon, with no blue left showing under it', () => {
  const blue = (rain) => {
    const program = build(`game "Sky" sketch
rate 60 Hz
world { rain = ${rain} }
body Floor { shape = ground(); material = grass; fixed = true }
tick {}
view { camera(vec3(0 m, 2 m, 0 m), vec3(0 m, 3.6 m, -(10 m))); sun(40 deg, 60 deg); clouds(0.1) }`);
    const scene = createSim(program).scene();
    const rows = createTracer(scene, materialsOf(scene, materialFinder(program)), cameraOf(scene), { width: 24, height: 12 }).rows(0, 12, 2);
    let [cold, warm] = [0, 0];
    for (let i = 0; i < rows.length; i += 10) [cold, warm] = [cold + rows[i + 2], warm + rows[i]];
    return cold / warm;
  };
  const [fair, storm] = [blue(0), blue(1)];
  assert.ok(fair > 1.3, `fair ${fair}`);
  assert.ok(storm > 0.9 && storm < 1.2, `storm ${storm}`);
});

test('lightning is an event with a place, and thunder is deeper from far away', () => {
  const sim = createSim(build(`game "Bolt" sketch
rate 60 Hz
body Floor { shape = ground(); material = grass; fixed = true }
tick { if every(1 s) { lightning(vec3(400 m, 0 m, 0 m)) } }`));
  sim.step({});
  assert.deepEqual(sim.events, [{ do: 'lightning', at: [400, 0, 0] }]);
  const near = describeSound(thunder(150));
  const far = describeSound(thunder(5000));
  assert.ok(near.brightness > far.brightness * 1.5, `${near.brightness} ${far.brightness}`);
  assert.ok(far.seconds > 2);
});

test('photographs show wet ground darker, and snow white', () => {
  const shot = (world) => {
    const program = build(`game "Shot" sketch
rate 60 Hz
world { ${world} }
body Floor { shape = ground(); material = asphalt; fixed = true }
tick {}
view { camera(vec3(0 m, 3 m, 0 m), vec3(0 m, 0 m, -1 m)); clouds(1) }`);
    const scene = createSim(program).scene();
    const rows = createTracer(scene, materialsOf(scene, materialFinder(program)), cameraOf(scene), { width: 24, height: 24 }).rows(0, 24, 4);
    let sum = 0;
    for (let i = 0; i < rows.length; i += 10) sum += rows[i + 3]; // the colour of what is seen
    return sum / (rows.length / 10) / 4;
  };
  const [dry, wet, white] = [shot('rain = 0'), shot('rain = 0.8'), shot('snow = 1')];
  assert.ok(white > 0.6 && dry < 0.2, `snow ${white}, dry ${dry}`);
  assert.ok(wet < dry * 0.85, `wet ${wet}, dry ${dry}`);
});
