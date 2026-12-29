// Makes a film of a game, in the browser. The game is played again from a copy, exactly as it went, and
// every picture gets all the time it needs, so a slow phone makes as smooth a film as a fast computer.
// The browser packs pictures and sound (WebCodecs), and mp4.js puts them in one file.

import { createAudio } from './audio.js';
import { createOperator } from './camera.js';
import { createSurface } from './canvas.js';
import { writeMp4 } from './mp4.js';
import { createRenderer } from './render.js';

/** How many ticks of the game go into each picture. */
export function chunksOf({ ticks, rate, fps }) {
  const pictures = Math.max(1, Math.round((ticks / rate) * fps));
  return Array.from({ length: pictures }, (_, k) => Math.round(((k + 1) * ticks) / pictures) - Math.round((k * ticks) / pictures));
}
export function plansFor(shape, short = 1080) {
  const long = Math.round((short * 16) / 9 / 2) * 2;
  return { wide: { width: long, height: short }, tall: { width: short, height: long }, square: { width: short, height: short } }[shape];
}

const PICTURES = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'vp09.00.40.08', 'vp09.00.31.08'];
const SOUNDS = ['mp4a.40.2', 'opus'];
async function firstThatWorks(Encoder, configs) {
  for (const c of configs) {
    const found = await Encoder?.isConfigSupported(c).catch(() => null);
    if (found?.supported) return c;
  }
  return null;
}
export const canFilm = () => typeof globalThis.VideoEncoder === 'function' && typeof globalThis.VideoFrame === 'function';

/**
 * @param {object} program
 * @param {{
 *   sim: object, frames: object[], models: Map, find: Function, loadFile?: Function,
 *   width: number, height: number, fps?: number, quality?: string, title?: string, orbit?: object, before?: number,
 *   progress?: (share: number, words: string) => void, stopped?: () => boolean,
 * }} plan `sim` is the game at the start, `frames` what was pressed at each tick, and `before` how many of those only lead up to the film
 * @returns {Promise<{ bytes: Uint8Array, seconds: number, codecs: string[], pictures: number }>}
 */
export async function makeFilm(program, plan) {
  if (!canFilm()) throw new Error('This browser can\'t make films. Try a newer Chrome, Edge, Safari or Firefox');
  const { sim, frames, width, height, fps = 30, before = 0, progress = () => {}, stopped = () => false } = plan;
  const songs = new Map(plan.songs);
  for (let i = 0; i < Math.max(0, before - program.rate * 2); i++) {
    sim.stepFrame(frames[i]);
    keepSongs(program, sim, songs);
  }
  const led = frames.slice(Math.max(0, before - program.rate * 2), before);
  const rest = frames.slice(before);
  const steps = chunksOf({ ticks: rest.length, rate: program.rate, fps });
  const config = await firstThatWorks(VideoEncoder, PICTURES.map((codec) => ({ codec, width, height, bitrate: Math.round(width * height * fps * 0.2), framerate: fps, latencyMode: 'quality', ...(codec.startsWith('avc') ? { avc: { format: 'avc' } } : {}) })));
  if (!config) throw new Error(`This browser can't write a film of ${width} by ${height}. Try a smaller one`);

  progress(0, 'Recording the sound');
  const audio = await recordSound(program, { ...plan, sim: sim.fork(), led, rest, steps, fps, songs }).catch((e) => (console.warn('Koalistic: this film has no sound.', e), null));

  const video = { codec: config.codec, width, height, description: null, samples: [] };
  let broken = null;
  const encoder = new VideoEncoder({
    output(chunk, about) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      video.description ??= about?.decoderConfig?.description ?? null;
      video.samples.push({ data, duration: 1e6 / fps, key: chunk.type === 'key' });
    },
    error(e) {
      broken = e;
    },
  });
  encoder.configure(config);
  const set = createSet(program, plan);
  try {
    for (const f of led) set.tick(sim, f, 1 / program.rate);
    await set.settle(sim);
    for (let i = 0, at = 0; i < steps.length; i++) {
      if (stopped()) return null;
      if (broken) throw broken;
      for (let k = 0; k < steps[i]; k++) set.tick(sim, rest[at++]);
      set.draw(sim, 1 / fps, i / fps, steps.length / fps);
      const picture = new VideoFrame(set.canvas, { timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps) });
      encoder.encode(picture, { keyFrame: i % (fps * 2) === 0 });
      picture.close();
      progress((i + 1) / steps.length, `Drawing picture ${i + 1} of ${steps.length}`);
      do await new Promise((next) => setTimeout(next, 0)); while (encoder.encodeQueueSize > 2 && !broken);
    }
    await encoder.flush();
    if (broken) throw broken;
  } finally {
    set.close();
    if (encoder.state !== 'closed') encoder.close();
  }
  return { bytes: writeMp4({ video, audio }), seconds: steps.length / fps, codecs: [video.codec, ...(audio ? [audio.codec] : [])], pictures: steps.length };
}

/** Music that began before the film does has to be playing when it starts. */
function keepSongs(program, sim, songs) {
  for (const e of sim.events) {
    if (!Object.hasOwn(program.music, e.sound ?? '')) continue;
    if (e.do === 'stop') songs.delete(e.sound);
    else if (!songs.has(e.sound)) songs.set(e.sound, e.volume);
  }
}

/** Where the film is shot: a canvas of its own, a camera, and the name of the game over the first seconds. */
function createSet(program, { models, find, width, height, quality = 'high', title = '', orbit, me = 0 }) {
  const solid = program.bodyGroups.length > 0 || program.view !== null;
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const over = canvas.getContext('2d', { alpha: false });
  const screen = solid ? Object.assign(document.createElement('canvas'), { width, height }) : null;
  const renderer = solid ? createRenderer(screen, { find, models, quality }) : null;
  const operator = createOperator();
  const shoot = (sim, dt) => {
    const scene = sim.scene(me);
    operator.follow(scene, dt, sim, orbit);
    renderer.render(scene, operator.view(scene.time), dt);
  };
  return {
    canvas,
    tick(sim, frame, dt = 0) {
      sim.stepFrame(frame);
      if (!solid) return;
      for (const e of sim.events) {
        if (e.do === 'lightning') renderer.strikeDown(e);
        if (e.do !== 'break' && e.do !== 'blast') continue;
        renderer.burst(e);
        operator.jolt(e);
      }
      if (sim.state.world) {
        const { memory, physics } = sim.state.world;
        for (const k of memory.knocks.slice(0, 6)) renderer.strike(k.at, physics.bodies[k.a].material.name, physics.bodies[k.b].material.name, k.speed);
      }
      if (dt) operator.follow(sim.scene(me), dt, sim, orbit);
    },
    /** Lets far land load and the eye of the camera get used to the light. */
    async settle(sim) {
      if (!solid) return;
      while (!renderer.prepare(sim.scene(me))) await new Promise((next) => setTimeout(next, 40));
      for (let i = 0; i < 40; i++) {
        shoot(sim, 1 / 30);
        await new Promise((next) => setTimeout(next, 0));
      }
    },
    draw(sim, dt, t, seconds) {
      if (solid) {
        shoot(sim, dt);
        over.drawImage(screen, 0, 0);
      } else sim.draw(createSurface(over, width, height), me);
      if (title) writeTitle(over, title, t, seconds, width, height);
    },
    close: () => renderer?.gl.getExtension('WEBGL_lose_context')?.loseContext(),
  };
}

function writeTitle(ctx, words, t, seconds, W, H) {
  const long = Math.min(3.2, seconds * 0.4);
  const seen = Math.min(1, Math.max(0, (t - 0.25) / 0.5), Math.max(0, (long - t) / 0.6));
  if (seen <= 0) return;
  ctx.save();
  let size = Math.min(W * 0.11, H * 0.13);
  const font = () => { ctx.font = `800 ${size}px ui-rounded, "SF Pro Rounded", "Nunito", system-ui, sans-serif`; };
  font();
  size *= Math.min(1, (W * 0.88) / ctx.measureText(words).width);
  font();
  ctx.globalAlpha = seen;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = size * 0.35;
  ctx.shadowOffsetY = size * 0.04;
  ctx.fillStyle = '#fff';
  ctx.fillText(words, W / 2, H * (W > H ? 0.8 : 0.2));
  ctx.restore();
}

/** Plays the game once more with only its sound, faster than real time, and packs what is heard. */
async function recordSound(program, { sim, led, rest, steps, fps, songs, find, loadFile, orbit, me = 0 }) {
  const rate = 48000;
  if (!globalThis.OfflineAudioContext?.prototype.suspend || !globalThis.AudioEncoder) return null;
  const config = await firstThatWorks(AudioEncoder, SOUNDS.map((codec) => ({ codec, sampleRate: rate, numberOfChannels: 2, bitrate: 160000 })));
  if (!config) return null;
  const ctx = new OfflineAudioContext(2, Math.ceil((steps.length / fps) * rate), rate);
  const audio = createAudio(program, find, loadFile, ctx);
  audio.start();
  await audio.prepare();
  const operator = createOperator();
  const solid = program.bodyGroups.length > 0 || program.view !== null;
  let at = 0;
  for (const f of led) {
    sim.stepFrame(f);
    keepSongs(program, sim, songs);
    if (solid) operator.follow(sim.scene(me), 1 / program.rate, sim, orbit);
  }
  audio.events([...songs].map(([sound, volume]) => ({ do: 'play', sound, volume })));
  const act = (k) => {
    for (let n = 0; n < steps[k]; n++) {
      sim.stepFrame(rest[at++]);
      audio.events(sim.events);
      if (sim.state.world) audio.touch(sim.state.world);
    }
    if (!solid) return;
    const scene = sim.scene(me);
    operator.follow(scene, 1 / fps, sim, orbit);
    audio.frame(scene, operator.eye, operator.forward, 1 / fps, sim.state.world);
  };
  act(0);
  for (let k = 1; k < steps.length; k++) {
    ctx.suspend(k / fps).then(() => {
      try {
        act(k);
      } finally {
        ctx.resume();
      }
    });
  }
  const heard = await ctx.startRendering();

  const out = { codec: config.codec, rate, channels: 2, description: null, samples: [] };
  let broken = null;
  const encoder = new AudioEncoder({
    output(chunk, about) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      out.description ??= about?.decoderConfig?.description ?? null;
      out.samples.push({ data, duration: chunk.duration || (1024 / rate) * 1e6, key: true });
    },
    error(e) {
      broken = e;
    },
  });
  encoder.configure(config);
  const sides = [heard.getChannelData(0), heard.getChannelData(1)];
  // Files can't hold anything louder than 1, so a very loud film is turned down as a whole.
  let peak = 0;
  for (const s of sides) for (let i = 0; i < s.length; i++) peak = Math.max(peak, Math.abs(s[i]));
  if (peak > 0.89) for (const s of sides) for (let i = 0; i < s.length; i++) s[i] *= 0.89 / peak;
  for (let i = 0; i < heard.length; i += 4800) {
    const n = Math.min(4800, heard.length - i);
    const data = new Float32Array(n * 2);
    sides.forEach((s, c) => data.set(s.subarray(i, i + n), c * n));
    const piece = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / rate) * 1e6), data });
    encoder.encode(piece);
    piece.close();
  }
  await encoder.flush();
  encoder.close();
  if (broken) throw broken;
  return out.samples.length ? out : null;
}
