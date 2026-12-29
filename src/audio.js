// Plays a game's sounds in the browser: knocks from the physics, sounds the game asks for,
// engines, music, and where each one is in the world.

import { echo, playDrum, playNote, readMusic, renderSound, scrape, strike } from './synth.js';

const SOUND_SPEED = 343; // m/s
const VOICES = 28;

/**
 * @param {object} program
 * @param {(name: string) => object} find finds materials
 * @param {(name: string) => Promise<ArrayBuffer>} [loadFile] for sounds that are recordings
 */
export function createAudio(program, find, loadFile) {
  let ctx = null;
  let out = null;
  let room = null;
  let loud = true;
  let ears = { at: [0, 0, 0] };
  const buffers = new Map();
  const loops = new Map();
  const songs = new Map();
  let voices = 0;

  function start() {
    if (ctx) return void (ctx.state === 'suspended' && ctx.resume());
    const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!Context) return undefined;
    ctx = new Context({ latencyHint: 'interactive' });
    const press = ctx.createDynamicsCompressor();
    press.threshold.value = -14;
    press.ratio.value = 5;
    press.attack.value = 0.004;
    press.release.value = 0.2;
    out = ctx.createGain();
    out.gain.value = loud ? 0.9 : 0;
    out.connect(press).connect(ctx.destination);
    room = ctx.createConvolver();
    const [l, r] = echo(1.1, 0.45, { rate: ctx.sampleRate });
    const b = ctx.createBuffer(2, l.length, ctx.sampleRate);
    b.copyToChannel(l, 0);
    b.copyToChannel(r, 1);
    room.buffer = b;
    const back = ctx.createGain();
    back.gain.value = 0.16;
    room.connect(back).connect(out);
    return undefined;
  }

  const buffer = (key, make) => {
    if (!buffers.has(key)) {
      const data = make();
      const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
      b.copyToChannel(data, 0);
      buffers.set(key, b);
    }
    return buffers.get(key);
  };

  /** A place for a sound to come from, with the delay of its distance. */
  function place(at, node) {
    if (!at) {
      node.connect(out);
      return { wait: 0, move() {} };
    }
    const p = ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 2;
    p.rolloffFactor = 1.1;
    const move = ([x, y, z]) => {
      if (p.positionX) {
        p.positionX.value = x;
        p.positionY.value = y;
        p.positionZ.value = z;
      } else p.setPosition(x, y, z);
    };
    move(at);
    node.connect(p);
    p.connect(out);
    p.connect(room);
    return { wait: Math.min(1, Math.hypot(...at.map((v, i) => v - ears.at[i])) / SOUND_SPEED), move };
  }

  function once(b, { at, volume = 1, pitch = 1, cut = null, music = false }) {
    if (voices >= VOICES && !music) return null;
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = Math.min(8, Math.max(0.1, pitch));
    const gain = ctx.createGain();
    gain.gain.value = Math.min(3, Math.max(0, volume));
    let node = src;
    if (cut) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = cut;
      node = src.connect(f);
    }
    node.connect(gain);
    const { wait } = place(at, gain);
    voices++;
    src.onended = () => {
      voices--;
      gain.disconnect();
    };
    src.start(ctx.currentTime + wait);
    return src;
  }

  function named(name) {
    const layers = program.sounds[name];
    if (!layers) return null;
    if (!buffers.has(name)) {
      const { data, files, loop } = renderSound(layers, find, { rate: ctx.sampleRate });
      const b = buffer(name, () => data);
      b.loops = loop;
      for (const file of files) {
        loadFile?.(file).then((bytes) => ctx.decodeAudioData(bytes)).then((d) => buffers.set(name, d)).catch(() => {});
      }
    }
    return buffers.get(name);
  }

  // Music is played a little ahead of time, note by note, so it starts at once.
  function song(name, on, volume = 1) {
    songs.get(name)?.stop();
    songs.delete(name);
    if (!on) return;
    const music = readMusic(program.music[name]);
    if (!music.events.length) return;
    const gain = ctx.createGain();
    gain.gain.value = 0.42 * music.volume * volume;
    gain.connect(out);
    const send = ctx.createGain();
    send.gain.value = 0.6;
    gain.connect(send).connect(room);
    let from = ctx.currentTime + 0.12;
    let i = 0;
    const ahead = () => {
      while (from + music.events[i].at < ctx.currentTime + 0.35) {
        const e = music.events[i];
        const key = `${e.instrument}/${e.drum ?? `${e.f.toFixed(2)}/${e.length.toFixed(3)}`}`;
        const b = buffer(key, () => (e.drum ? playDrum(e.drum, { rate: ctx.sampleRate }) : playNote(e.instrument, e.f, e.length, { rate: ctx.sampleRate })));
        const src = ctx.createBufferSource();
        src.buffer = b;
        const g = ctx.createGain();
        g.gain.value = e.volume;
        const pan = ctx.createStereoPanner?.();
        if (pan) pan.pan.value = e.side;
        (pan ? src.connect(g).connect(pan) : src.connect(g)).connect(gain);
        src.start(Math.max(ctx.currentTime, from + e.at));
        i++;
        if (i === music.events.length) {
          if (music.once) return clearInterval(timer);
          i = 0;
          from += music.seconds;
        }
      }
      return undefined;
    };
    const timer = setInterval(ahead, 90);
    ahead();
    songs.set(name, { stop() {
      clearInterval(timer);
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
      setTimeout(() => gain.disconnect(), 900);
    } });
  }

  /** Keeps a looping sound going while something keeps asking for it. */
  const wanted = new Set();
  function keepGoing(key, b, { at, volume, pitch, cut }) {
    let l = loops.get(key);
    if (!l) {
      if (loops.size > 14) return;
      const src = ctx.createBufferSource();
      src.buffer = b;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g);
      l = { src, f, g, ...place(at, g), far: null };
      src.start();
      loops.set(key, l);
    }
    const now = ctx.currentTime;
    // The pitch rises as a thing comes closer and drops as it leaves (the Doppler effect).
    const far = at ? Math.hypot(...at.map((v, i) => v - ears.at[i])) : 0;
    const towards = l.far === null || !ears.dt ? 0 : Math.max(-120, Math.min(120, (l.far - far) / ears.dt));
    l.far = far;
    l.src.playbackRate.setTargetAtTime(Math.min(8, Math.max(0.05, pitch * (SOUND_SPEED / (SOUND_SPEED - towards)))), now, 0.05);
    l.g.gain.setTargetAtTime(volume, now, 0.05);
    l.f.frequency.setTargetAtTime(cut ?? 16000, now, 0.05);
    if (at) l.move(at);
    wanted.add(key);
  }

  const cutFor = (a, b) => Math.min(16000, 260 * 10 ** (Math.max(0, Math.log10(Math.min(a.stiff, b.stiff)) - 6.5) * 0.42));

  /** Sounds of things touching, from the physics of the last tick. */
  function touch(world) {
    const { memory, physics } = world;
    if (!memory) return;
    for (const k of memory.knocks.slice(0, 8)) {
      const [ma, mb] = [physics.bodies[k.a].material, physics.bodies[k.b].material];
      for (const [i, m, other] of [[k.a, ma, mb], [k.b, mb, ma]]) {
        const { solid } = physics.bodies[i];
        // The ground doesn't ring, but loose ground still makes its own noise.
        if (solid.endless && m.loss < 0.18) continue;
        const size = Math.min(2.5, solid.endless ? 0.4 : Math.cbrt(solid.volume) * 1.1);
        const key = `knock/${m.name}/${size.toFixed(1)}`;
        const b = buffer(key, () => strike(m, Math.max(0.01, size), { rate: ctx.sampleRate }));
        const volume = Math.min(1.6, 0.16 * k.speed ** 1.15 * Math.min(2.2, 0.35 + size * 1.1));
        if (volume > 0.02) once(b, { at: k.at, volume, pitch: 0.95 + Math.random() * 0.1, cut: cutFor(m, other) * (0.6 + Math.min(1.4, k.speed * 0.25)) });
      }
    }
    for (const r of memory.rubs.slice(0, 40)) {
      const [ma, mb] = [physics.bodies[r.a].material, physics.bodies[r.b].material];
      const pace = r.slip + r.turn * 0.12;
      const volume = Math.min(0.55, 0.05 * Math.sqrt(pace) * Math.log10(1 + r.push * 0.2));
      if (volume < 0.015) continue;
      const m = ma.rough > mb.rough ? ma : mb;
      keepGoing(`rub/${Math.min(r.a, r.b)}/${Math.max(r.a, r.b)}`, buffer(`scrape/${m.name}`, () => scrape(m, { rate: ctx.sampleRate })), { at: r.at, volume, pitch: Math.min(2.2, 0.45 + pace * 0.13), cut: cutFor(ma, mb) * 0.8 });
    }
  }

  return {
    start,
    get on() {
      return loud;
    },
    set on(v) {
      loud = v;
      if (out) out.gain.setTargetAtTime(v ? 0.9 : 0, ctx.currentTime, 0.03);
    },
    get ready() {
      return ctx?.state === 'running';
    },
    /** Sounds the game asked for with play, play_at and stop. */
    events(list) {
      if (ctx?.state !== 'running') return;
      for (const e of list) {
        if (Object.hasOwn(program.music, e.sound)) {
          if (e.do === 'stop') song(e.sound, false);
          else if (!songs.has(e.sound)) song(e.sound, true, e.volume);
        } else if (e.do === 'play') {
          const b = named(e.sound);
          if (b) once(b, { at: e.at, volume: e.volume, pitch: e.pitch });
        }
      }
    },
    touch(world) {
      if (ctx?.state === 'running') touch(world);
    },
    /** Once a frame: where the listener is, and what should keep sounding. */
    frame(scene, eye, forward, dt) {
      if (ctx?.state !== 'running') return;
      const jumped = Math.hypot(...eye.map((v, i) => v - ears.at[i])) > 5;
      ears = { at: eye.slice(), dt: jumped ? 0 : dt };
      const L = ctx.listener;
      if (L.positionX) {
        [L.positionX.value, L.positionY.value, L.positionZ.value] = eye;
        [L.forwardX.value, L.forwardY.value, L.forwardZ.value] = forward;
        [L.upX.value, L.upY.value, L.upZ.value] = [0, 1, 0];
      } else {
        L.setPosition(...eye);
        L.setOrientation(...forward, 0, 1, 0);
      }
      scene.hear.forEach((h, i) => {
        const b = named(h.sound);
        if (b) keepGoing(`hear/${h.sound}/${i}`, b, { at: h.at, volume: Math.max(0, h.volume), pitch: h.pitch });
      });
      scene.fire.forEach((f, i) => keepGoing(`fire/${i}`, buffer('scrape/fire', () => scrape(find('gravel'), { rate: ctx.sampleRate })), { at: f.at, volume: 0.22 * Math.min(2, f.size), pitch: 0.5, cut: 1400 }));
      const blow = Math.hypot(...scene.wind);
      if (blow > 1) keepGoing('wind', buffer('scrape/wind', () => scrape(find('snow'), { rate: ctx.sampleRate })), { volume: Math.min(0.25, blow * 0.012), pitch: 0.25 + blow * 0.012, cut: 260 + blow * 40 });
      if (scene.water && scene.water.height > 0.05) keepGoing('sea', buffer('scrape/sea', () => scrape(find('sand'), { rate: ctx.sampleRate })), { volume: Math.min(0.2, 0.06 + scene.water.height * 0.1) * (0.7 + 0.3 * Math.sin(scene.time * 0.7)), pitch: 0.4, cut: 900 });
      for (const [key, l] of loops) {
        if (wanted.has(key)) continue;
        l.g.gain.setTargetAtTime(0, ctx.currentTime, 0.06);
        l.quiet = (l.quiet ?? 0) + 1;
        if (l.quiet > 20) {
          l.src.stop();
          l.g.disconnect();
          loops.delete(key);
        }
      }
      for (const key of wanted) loops.get(key).quiet = 0;
      wanted.clear();
    },
    /** Lets the game go quiet, such as when the page is hidden. */
    pause: () => ctx?.suspend(),
    resume: () => ctx?.resume(),
  };
}
