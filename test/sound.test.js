import test from 'node:test';
import assert from 'node:assert/strict';
import { MATERIALS } from '../src/materials.js';
import { describeSound, hertz, notesOf, pitchOf, playNote, readMusic, renderMusic, renderSound, scrape, strike, wav } from '../src/synth.js';

const m = (name) => MATERIALS.get(name);

test('steel rings longer than oak, and oak longer than rubber', () => {
  const [steel, oak, rubber] = ['steel', 'oak', 'rubber'].map((n) => describeSound(strike(m(n), 0.3)).seconds);
  assert.ok(steel > oak * 1.8 && oak > rubber, `${steel} ${oak} ${rubber}`);
});

test('small things sound higher than big ones, and stiff things higher than soft ones', () => {
  assert.ok(pitchOf(m('oak'), 0.1) > pitchOf(m('oak'), 0.8) * 3);
  assert.ok(pitchOf(m('glass'), 0.3) > pitchOf(m('rubber'), 0.3));
  assert.ok(describeSound(strike(m('gold'), 0.02)).pitch > 2000, 'a coin rings high');
});

test('no sound is silent, too loud or broken', () => {
  for (const [name, mat] of MATERIALS) {
    for (const size of [0.02, 0.4, 3]) {
      const d = strike(mat, size);
      assert.ok(d.every(Number.isFinite), name);
      const { peak } = describeSound(d);
      assert.ok(peak > 0.5 && peak <= 0.81, `${name} ${size}: ${peak}`);
    }
    assert.ok(scrape(mat).every(Number.isFinite));
  }
});

test('notes and chords have the right pitch', () => {
  assert.equal(hertz(notesOf('A4', 'piano')[0]), 440);
  assert.deepEqual(notesOf('Am', 'pad'), [57, 60, 64]);
  assert.deepEqual(notesOf('C4+E4', 'piano'), [60, 64]);
  for (const [i, f] of [['piano', 440], ['pluck', 220], ['flute', 660], ['bass', 82.4]]) {
    const { pitch } = describeSound(playNote(i, f, 0.6));
    assert.ok(Math.abs(Math.log2(pitch / f)) < 0.06, `${i} plays ${pitch} instead of ${f}`);
  }
});

test('music keeps time, holds notes and loops without a gap', () => {
  const music = { tempo: 120, parts: [{ instrument: 'piano', notes: 'C4 _ E4 . | G4 . . .' }, { instrument: 'drums', notes: 'k.x.' }] };
  const { seconds, events } = readMusic(music);
  assert.equal(seconds, 2);
  assert.ok(Math.abs(events.find((e) => e.instrument === 'piano').length - 0.48) < 1e-9);
  assert.deepEqual(events.filter((e) => e.drum === 'k').map((e) => e.at), [0, 1]);
  const { left, loop } = renderMusic(music, { rate: 22050 });
  assert.equal(left.length, 44100);
  assert.ok(loop && Math.abs(left[0] - left.at(-1)) < 0.35);
});

test('sound layers are mixed one after another where the game says so', () => {
  const { data } = renderSound([{ kind: 'tone', wave: 'sine', from: 500, to: 500, length: 0.1, volume: 0.5 }, { kind: 'pause', length: 0.3 }, { kind: 'strike', material: 'oak', size: 0.2, volume: 0.5 }], m);
  assert.ok(data.length > 0.32 * 44100);
  assert.ok(data.slice(0.15 * 44100, 0.29 * 44100).every((v) => v === 0));
});

test('WAV files have a correct header', () => {
  const file = wav([new Float32Array(100)]);
  assert.equal(file.length, 244);
  assert.equal(String.fromCharCode(...file.slice(0, 4), ...file.slice(8, 12)), 'RIFFWAVE');
});
