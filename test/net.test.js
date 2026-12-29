// Online play over connections that are slow, uneven and lose messages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, createSim } from '../src/index.js';
import { createMatch } from '../src/net.js';

const DUEL = `game "Duel" ship
rate 60 Hz
players 3
input { jump, move: stick }
state { hops = 0 }
body Floor { shape = ground(); material = concrete; fixed = true }
body Player[3] { shape = sphere(0.4 m); material = rubber; position = vec3(index * 2 m, 0.4 m, 0 m); lonely = false }
body Crate[4] { shape = box(0.5 m, 0.5 m, 0.5 m); material = pine; position = vec3(index * 1 m, 0.25 m, -2 m) }
tick {
  for p in Player {
    push(p, vec3(p.move.x, 0, -p.move.y) * p.mass * 12 m/s^2)
    if p.jump.pressed and grounded(p) { kick(p, vec3(0, 4, 0) * p.mass * 1 m/s); hops += 1 }
    p.lonely = not p.here
  }
  if random(0, 1) < 0.01 { kick(Crate[0], vec3(0, 30, 0) * 1 N*s) }
}
always "a" { true }
`;
const { program } = compile(DUEL);

/** Runs a match between several players on a made-up network, and returns their sides of it. */
function play({ seconds, late, uneven, lose, twice = 0, leaver = null }) {
  let seed = 12345;
  const chance = () => ((seed = Math.imul(seed ^ (seed >>> 13), 1274126177) + 1013904223) >>> 0) / 4294967296;
  const mail = [];
  let now = 0;
  const sides = [0, 1, 2].map((me) => createMatch(createSim(program, { seed: 7 }), {
    me,
    send(m) {
      const text = JSON.stringify(m);
      for (let to = 0; to < 3; to++) {
        if (to === me) continue;
        for (let k = 0; k < (chance() < twice ? 2 : 1); k++) if (chance() >= lose) mail.push({ to, at: now + late + chance() * uneven, text });
      }
    },
  }));
  const frames = seconds * 60;
  let gone = false;
  for (let f = 0; f < frames * 3 && sides.some((s, i) => s.sim.tick < frames && !(gone && i === leaver)); f++) {
    now = f / 60;
    for (let i = mail.length - 1; i >= 0; i--) if (mail[i].at <= now) sides[mail[i].to].receive(JSON.parse(mail.splice(i, 1)[0].text));
    if (leaver !== null && !gone && f === 200) {
      gone = true;
      // The room tells everyone the same tick: the earliest that anyone could be missing.
      const tick = Math.min(...sides.filter((_, i) => i !== leaver).map((s) => s.heard(leaver))) + 1;
      sides.forEach((s, i) => i !== leaver && s.leave(leaver, tick));
    }
    sides.forEach((s, me) => {
      if ((gone && me === leaver) || s.sim.tick >= frames) return;
      // One player's computer hiccups now and then.
      if (me === 1 && f % 97 < 5) return;
      s.tick({ jump: Math.sin(f * 0.13 + me) > 0.8, move: [Math.sin(f * 0.05 + me * 2), Math.cos(f * 0.07 + me)] });
    });
  }
  // Let the last messages arrive.
  for (let k = 0; k < 120; k++) {
    now += 1 / 60;
    for (let i = mail.length - 1; i >= 0; i--) if (mail[i].at <= now) sides[mail[i].to].receive(JSON.parse(mail.splice(i, 1)[0].text));
    sides.forEach((s, i) => !(gone && i === leaver) && s.resend());
  }
  return sides;
}
/** The fingerprint of each side at the last tick that everyone has settled. */
const compare = (sides, skip = null) => {
  const live = sides.filter((_, i) => i !== skip);
  for (const s of live) s.stats.checked = true;
  return live.map((s) => s.stats.apart);
};

test('players on a slow, uneven network stay in exactly the same game', () => {
  const sides = play({ seconds: 12, late: 0.06, uneven: 0.05, lose: 0 });
  assert.deepEqual(compare(sides), [false, false, false]);
  assert.ok(sides[0].stats.rollbacks > 10, 'guesses were wrong at times, and were put right');
  assert.ok(sides[0].stats.deepest <= 24);
});

test('lost, repeated and shuffled messages do no harm', () => {
  const sides = play({ seconds: 12, late: 0.04, uneven: 0.12, lose: 0.2, twice: 0.2 });
  assert.deepEqual(compare(sides), [false, false, false]);
});

test('when someone leaves, the others carry on together', () => {
  const sides = play({ seconds: 8, late: 0.05, uneven: 0.03, lose: 0.05, leaver: 2 });
  assert.deepEqual(compare(sides, 2), [false, false]);
  assert.equal(sides[0].here[2], false);
  assert.equal(sides[0].sim.read('Player[2].lonely'), true);
});

test('a game that drifts apart is noticed', () => {
  const inbox = [[], []];
  const two = compile(DUEL.replace('players 3', 'players 2').replace('Player[3]', 'Player[2]')).program;
  const sides = [7, 8].map((seed, me) => createMatch(createSim(two, { seed }), { me, send: (m) => inbox[1 - me].push(m) }));
  for (let i = 0; i < 400; i++) {
    sides.forEach((s, me) => {
      for (const m of inbox[me].splice(0)) s.receive(m);
      s.tick({});
    });
  }
  assert.ok(sides[0].stats.apart, 'two different seeds must not pass as one game');
});

test('nonsense from the network is ignored', () => {
  const s = createMatch(createSim(program, { seed: 1 }), { me: 0, send() {} });
  for (const m of [null, 5, {}, { kind: 'in', from: 9 }, { kind: 'in', from: 1, tick: 'x', list: [] }, { kind: 'in', from: 1, tick: 2, list: [['a']] }, { kind: 'in', from: 1, tick: 1e9, list: [[0, 0, 0]] }, { kind: 'note', from: 1, tick: 3 }]) s.receive(m);
  for (let i = 0; i < 20; i++) s.tick({});
  assert.ok(s.sim.tick > 10);
});
