// Plays a game's sounds in the browser: knocks from the physics, sounds the game asks for,
// engines, music, and where each one is in the world.

import { muffle, roomAround } from './hearing.js';
import { boom, crash, echo, playDrum, playNote, rainfall, readMusic, renderSound, scrape, strike, thunder } from './synth.js';

const SOUND_SPEED = 343; // m/s
const VOICES = 28;

/**
 * @param {object} program
 * @param {(name: string) => object} find finds materials
 * @param {(name: string) => Promise<ArrayBuffer>} [loadFile] for sounds that are recordings
 * @param {OfflineAudioContext} [given] records the sound for a film instead of playing it, as fast as it can
 */
export function createAudio(program, find, loadFile, given = null) {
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
    if (!given && !Context) return undefined;
    ctx = given ?? new Context({ latencyHint: 'interactive' });
    const press = ctx.createDynamicsCompressor();
    press.threshold.value = -14;
    press.ratio.value = 5;
    press.attack.value = 0.004;
    press.release.value = 0.2;
    out = ctx.createGain();
    out.gain.value = loud ? 0.9 : 0;
    out.connect(press).connect(ctx.destination);
    room = ctx.createGain();
    ring(1.1, 0.16);
    return undefined;
  }

  // The echo of the place the listener is in. Moving into another place fades one into the next.
  const LENGTHS = [0.15, 0.3, 0.5, 0.8, 1.2, 1.8, 2.7, 4, 6];
  let ringing = null;
  function ring(seconds, wet) {
    const length = LENGTHS.reduce((a, b) => (Math.abs(Math.log(b / seconds)) < Math.abs(Math.log(a / seconds)) ? b : a));
    const now = ctx.currentTime;
    if (ringing?.length !== length) {
      const old = ringing;
      const wall = ctx.createConvolver();
      const key = `echo/${length}`;
      if (!buffers.has(key)) {
        const [l, r] = echo(length, 0.45, { rate: ctx.sampleRate });
        const b = ctx.createBuffer(2, l.length, ctx.sampleRate);
        b.copyToChannel(l, 0);
        b.copyToChannel(r, 1);
        buffers.set(key, b);
      }
      wall.buffer = buffers.get(key);
      const back = ctx.createGain();
      back.gain.value = 0;
      room.connect(wall).connect(back).connect(out);
      ringing = { length, wall, back };
      if (old) {
        old.back.gain.setTargetAtTime(0, now, 0.15);
        if (!given) setTimeout(() => {
          room.disconnect(old.wall);
          old.back.disconnect();
        }, 1200);
      }
    }
    ringing.back.gain.setTargetAtTime(wet, now, 0.25);
  }

  // What stands between each place and the ear. Close enough is good enough, so it is remembered.
  let near = null;
  const heard = new Map();
  function inTheWay(at) {
    if (!near || !at) return { gain: 1, cut: 20000 };
    const key = [...at, ...ears.at].map((v) => Math.round(v * 1.4)).join();
    let h = heard.get(key);
    if (!h || ctx.currentTime - h.when > 0.4) {
      if (heard.size > 300) heard.clear();
      heard.set(key, (h = { ...muffle(near, ears.at, at), when: ctx.currentTime }));
    }
    return h;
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
  function place(at, node, carries = 2) {
    if (!at) {
      node.connect(out);
      return { wait: 0, move() {} };
    }
    const p = ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = carries; // up to here it is as loud as it gets: 2 m for small things, more for a wall coming down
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

  function once(b, { at, volume = 1, pitch = 1, cut = null, music = false, carries }) {
    if (voices >= VOICES && !music) return null;
    const between = inTheWay(at);
    if (between.gain < 1) [volume, cut] = [volume * between.gain, Math.min(cut ?? 20000, between.cut)];
    const src = ctx.createBufferSource();
    src.buffer = b;
    src.playbackRate.value = Math.min(8, Math.max(0.1, pitch));
    const gain = ctx.createGain();
    gain.gain.value = Math.min(3, Math.max(0, volume));
    let node = src;
    if (cut) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = Math.min(cut, 20000);
      node = src.connect(f);
    }
    node.connect(gain);
    const { wait } = place(at, gain, carries);
    voices++;
    src.onended = () => {
      voices--;
      gain.disconnect();
    };
    src.start(ctx.currentTime + wait);
    return src;
  }

  const coming = []; // recordings on their way
  function named(name) {
    const layers = program.sounds[name];
    if (!layers) return null;
    if (!buffers.has(name)) {
      const { data, files, loop } = renderSound(layers, find, { rate: ctx.sampleRate });
      const b = buffer(name, () => data);
      b.loops = loop;
      for (const file of files) {
        const got = loadFile?.(file).then((bytes) => ctx.decodeAudioData(bytes)).then((d) => {
          d.loops = loop;
          buffers.set(name, d);
        }).catch(() => {});
        if (got) coming.push(got);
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
      if (i >= music.events.length) return undefined;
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
          if (music.once) return void clearInterval(timer);
          i = 0;
          from += music.seconds;
        }
      }
      return undefined;
    };
    const timer = given ? null : setInterval(ahead, 90);
    ahead();
    songs.set(name, { volume, ahead, stop() {
      clearInterval(timer);
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
      if (!given) setTimeout(() => gain.disconnect(), 900);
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
    const between = inTheWay(at);
    if (between.gain < 1) [volume, cut] = [volume * between.gain, Math.min(cut ?? 16000, between.cut)];
    // The pitch rises as a thing comes closer and drops as it leaves (the Doppler effect).
    const far = at ? Math.hypot(...at.map((v, i) => v - ears.at[i])) : 0;
    const towards = l.far === null || !ears.dt ? 0 : Math.max(-120, Math.min(120, (l.far - far) / ears.dt));
    l.far = far;
    l.src.playbackRate.setTargetAtTime(Math.min(8, Math.max(0.05, pitch * (SOUND_SPEED / (SOUND_SPEED - towards)))), now, 0.05);
    l.g.gain.setTargetAtTime(volume, now, 0.05);
    l.f.frequency.setTargetAtTime(Math.min(cut ?? 16000, 20000), now, 0.05);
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

  let sounded = 0;
  const playing = () => (given ? ctx !== null : ctx?.state === 'running');
  return {
    start,
    /** Makes every sound and fetches every recording now, so that none of them comes late. */
    async prepare() {
      for (const name of Object.keys(program.sounds)) named(name);
      await Promise.all(coming);
    },
    /** The music that is on now, by name, with how loud it is. */
    get songs() {
      return [...songs].map(([name, s]) => [name, s.volume]);
    },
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
      if (!playing()) return;
      let crashes = 0;
      for (const e of list) {
        if (e.do === 'break') {
          if ((crashes += 1) > 3) continue;
          const m = find(e.material);
          const [size, count] = [Math.min(1.2, Math.round(e.size * 12) / 12 || 0.05), Math.min(48, 4 * Math.ceil(e.count / 4))];
          const loud = Math.min(2.4, 0.35 + 0.22 * Math.log10(1 + e.energy) * Math.sqrt(size + 0.2));
          once(buffer(`crash/${m.name}/${size}/${count}`, () => crash(m, size, count, { rate: ctx.sampleRate })), { at: e.at, volume: loud, pitch: 0.92 + Math.random() * 0.16, carries: Math.min(14, 2 + 1.1 * Math.log10(1 + e.energy) * Math.sqrt(size)) });
        } else if (e.do === 'lightning') {
          const far = Math.hypot(...e.at.map((v, i) => v - ears.at[i]));
          const step = [60, 200, 500, 1200, 2500, 5000].reduce((a, b) => (Math.abs(b - far) < Math.abs(a - far) ? b : a));
          const src = ctx.createBufferSource();
          src.buffer = buffer(`thunder/${step}`, () => thunder(step, { rate: ctx.sampleRate }));
          src.playbackRate.value = 0.92 + Math.random() * 0.16;
          const g = ctx.createGain();
          g.gain.value = Math.min(1.8, 420 / (180 + far) + 0.18);
          src.connect(g).connect(out);
          src.start(ctx.currentTime + Math.min(25, far / SOUND_SPEED));
        } else if (e.do === 'blast') {
          const step = 10 ** (Math.round(Math.log10(Math.max(10, e.energy)) * 2) / 2);
          once(buffer(`boom/${step}`, () => boom(step, { rate: ctx.sampleRate })), { at: e.at, volume: Math.min(3, 0.9 + 0.35 * Math.log10(step / 1000)), pitch: 0.95 + Math.random() * 0.1, carries: 25 });
        } else if (Object.hasOwn(program.music, e.sound)) {
          if (e.do === 'stop') song(e.sound, false);
          else if (!songs.has(e.sound)) song(e.sound, true, e.volume);
        } else if (e.do === 'play') {
          const b = named(e.sound);
          if (b) once(b, { at: e.at, volume: e.volume, pitch: e.pitch });
        }
      }
    },
    touch(world) {
      if (playing()) touch(world);
    },
    /** Once a frame: where the listener is, and what should keep sounding. */
    frame(scene, eye, forward, dt, world = null) {
      if (!playing()) return;
      if (given) for (const s of songs.values()) s.ahead();
      near = world;
      if (world && (sounded -= dt) <= 0) {
        sounded = 0.5;
        const { seconds, wet } = roomAround(world, eye);
        ring(seconds, wet * 0.6);
      }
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
      if (scene.rain > 0.02) {
        // Under a roof, the rain is outside.
        const roof = world ? world.physics.ray(world.bodies, eye, [0, 1, 0], 60).body >= 0 : false;
        keepGoing('rain', buffer('rain', () => rainfall(1, { rate: ctx.sampleRate })), { volume: (0.1 + 0.42 * scene.rain) * (roof ? 0.45 : 1), pitch: 0.85 + 0.2 * scene.rain, cut: roof ? 1500 : 14000 });
      }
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
