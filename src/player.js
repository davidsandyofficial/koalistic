// Plays a game on a web page: keys, touch and gamepads in, picture, sound and words out.
// Works for 2D and 3D games, alone or online, on phones and computers.

import { createAudio } from './audio.js';
import { createOperator } from './camera.js';
import { createSurface } from './canvas.js';
import { canFilm, makeFilm, plansFor } from './film.js';
import { createMatch } from './net.js';
import { addSurvey, readLand } from './land.js';
import { createRenderer, qualityNames } from './render.js';
import { createSim, explain, packFrame } from './runtime.js';
import { missingMoves } from './scene.js';
import { addTable } from './tables.js';
import { materialFinder } from './world.js';

const STYLE = `
.koala { position: relative; width: 100%; height: 100%; overflow: hidden; background: #0d1512; color: #fff; font: 600 16px/1.35 ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", "Arial Rounded MT Bold", system-ui, sans-serif; -webkit-user-select: none; user-select: none; -webkit-touch-callout: none; -webkit-tap-highlight-color: transparent; touch-action: none; overscroll-behavior: none; }
.koala, .koala * { box-sizing: border-box; }
.koala canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.koala :focus-visible { outline: 3px solid #ffd166; outline-offset: 2px; }
.koala [hidden] { display: none !important; }
.k-bare > .k-words, .k-bare > .k-top, .k-bare > .k-pad, .k-bare > .k-keys, .k-bare > .k-wait { display: none !important; }
.k-words { position: absolute; inset: 0; pointer-events: none; padding: max(12px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right)) max(14px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left)); text-shadow: 0 1px 2px rgb(0 0 0 / .75), 0 0 14px rgb(0 0 0 / .45); }
.k-stats { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; max-width: 62%; }
.k-stat { display: flex; gap: 8px; align-items: baseline; }
.k-stat span { opacity: .85; font-size: 14px; }
.k-stat b { font-size: 24px; font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1.1; }
.k-bar { width: min(210px, 46vw); }
.k-bar span { display: block; font-size: 13px; opacity: .9; margin-bottom: 3px; }
.k-bar i { display: block; height: 10px; border-radius: 6px; background: rgb(0 0 0 / .45); overflow: hidden; }
.k-bar i::after { content: ""; display: block; height: 100%; width: calc(var(--share) * 100%); background: var(--paint, #ffd166); border-radius: 6px; }
.k-message { position: absolute; left: 5%; right: 5%; top: 24%; text-align: center; font-size: clamp(28px, 8vmin, 60px); font-weight: 850; line-height: 1.08; text-wrap: balance; }
.k-hint { position: absolute; left: 8%; right: 8%; bottom: max(23%, 176px); text-align: center; font-size: 17px; text-wrap: balance; }
.koala.k-desk .k-hint { bottom: 6%; }
.k-cross { position: absolute; left: 50%; top: 50%; width: 6px; height: 6px; margin: -3px; border-radius: 50%; background: #fff; box-shadow: 0 0 0 2px rgb(0 0 0 / .4); }
.k-tag { position: absolute; left: 0; top: 0; font-size: 14px; white-space: nowrap; will-change: transform; }
.k-top { position: absolute; top: max(10px, env(safe-area-inset-top)); right: max(10px, env(safe-area-inset-right)); display: flex; gap: 8px; }
.koala button { font: inherit; color: inherit; border: 0; cursor: pointer; touch-action: none; }
.k-round { width: 46px; height: 46px; border-radius: 50%; background: rgb(12 22 18 / .5); display: grid; place-items: center; padding: 0; }
.k-round svg { width: 22px; height: 22px; }
.k-pad { position: absolute; width: 132px; height: 132px; left: max(22px, env(safe-area-inset-left)); bottom: max(26px, env(safe-area-inset-bottom)); border-radius: 50%; background: rgb(12 22 18 / .28); border: 2px solid rgb(255 255 255 / .5); pointer-events: none; }
.k-pad i { position: absolute; left: 50%; top: 50%; width: 56px; height: 56px; margin: -28px; border-radius: 50%; background: rgb(255 255 255 / .55); }
.k-keys { position: absolute; right: max(18px, env(safe-area-inset-right)); bottom: max(24px, env(safe-area-inset-bottom)); display: flex; flex-wrap: wrap-reverse; flex-direction: row-reverse; gap: 14px; max-width: 220px; }
.k-key { min-width: 72px; height: 72px; padding: 0 12px !important; border-radius: 36px; background: rgb(12 22 18 / .46); box-shadow: inset 0 0 0 2px rgb(255 255 255 / .55); font-size: 14px !important; text-shadow: 0 1px 2px rgb(0 0 0 / .6); }
.k-key.down { background: rgb(255 255 255 / .85); color: #0d1512 !important; text-shadow: none; }
.k-sheet { position: absolute; inset: 0; display: grid; place-items: center; background: rgb(8 14 12 / .6); padding: 20px; overflow: auto; }
.k-card { width: min(380px, 100%); background: #14211b; border-radius: 18px; padding: 22px; display: grid; gap: 12px; box-shadow: 0 18px 60px rgb(0 0 0 / .45); }
.k-card h2 { margin: 0; font-size: 27px; font-weight: 850; line-height: 1.12; text-wrap: balance; }
.k-card p { margin: 0; font-weight: 500; opacity: .86; }
.k-card progress { width: 100%; height: 12px; accent-color: #ffd166; }
.k-card video { width: 100%; max-height: 52vh; border-radius: 12px; background: #000; touch-action: auto; }
.k-card input[type="checkbox"] { width: 24px; height: 24px; accent-color: #ffd166; }
.k-card button, .k-card select, .k-card input { min-height: 48px; border-radius: 12px; padding: 0 16px; background: #22352c; color: #fff; font: inherit; border: 0; width: 100%; touch-action: manipulation; user-select: text; -webkit-user-select: text; }
.k-card .k-go { background: #ffd166; color: #14211b; font-weight: 800; }
.k-links { display: flex; flex-wrap: wrap; gap: 6px 20px; }
.k-links a { color: #ffd166; padding: 8px 0; }
.k-card label { display: grid; gap: 5px; font-size: 14px; }
.k-card label > * { font-size: 16px; }
.k-code { font-size: 34px; letter-spacing: .16em; text-align: center; font-weight: 850; user-select: text; -webkit-user-select: text; }
.k-load { position: absolute; inset: 0; display: grid; place-items: center; background: #0d1512; text-align: center; padding: 24px; }
`;
const ICON = {
  menu: '<path d="M8 5v14M16 5v14"/>',
  on: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
  off: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/><path d="m16 9.5 5 5m0-5-5 5"/>',
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};
/** Browser storage that never gets in the way when it is switched off. */
const memory = {
  read(key) {
    try {
      return JSON.parse(localStorage.getItem(key));
    } catch {
      return null;
    }
  },
  write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch { /* the game still works, it just won't remember */ }
  },
};

// Keys that people expect for names games often use. Everything else gets 1, 2, 3 and so on.
const KEYS = {
  left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'], up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'],
  jump: ['Space'], touch: ['Space'], boost: ['ShiftLeft', 'ShiftRight'], run: ['ShiftLeft', 'ShiftRight'], sprint: ['ShiftLeft', 'ShiftRight'],
  fire: ['KeyF', 'Enter'], shoot: ['KeyF', 'Enter'], throw: ['KeyF', 'Enter'], use: ['KeyE'], grab: ['KeyE'], reload: ['KeyR'], brake: ['Space'], handbrake: ['Space'],
  gas: ['ArrowUp', 'KeyW'], crouch: ['KeyC'], kick: ['Space'], tilt_left: ['ArrowLeft', 'KeyA'], tilt_right: ['ArrowRight', 'KeyD'],
};
const MOUSE = new Set(['fire', 'shoot', 'throw']);

/** Works out the keys for every button of a game, so that no key does two things. */
export function keyPlan(controls) {
  const plan = new Map();
  const taken = new Set(controls.some((c) => c.kind === 'stick') ? ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'] : []);
  const spare = ['Space', 'KeyF', 'KeyE', 'KeyQ', 'KeyR', 'KeyC', 'KeyX', 'KeyZ', 'KeyV', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9'];
  const buttons = controls.filter((c) => c.kind === 'button');
  const give = (name, codes) => {
    const free = codes.filter((c) => !taken.has(c));
    free.forEach((c) => taken.add(c));
    plan.set(name, free);
  };
  for (const { name } of buttons) if (KEYS[name]) give(name, KEYS[name]);
  for (const { name } of buttons) if (!plan.get(name)?.length) give(name, [spare.find((c) => !taken.has(c)) ?? 'Space']);
  return plan;
}
/** Whether this computer's graphics are the kind built into an older processor, or none at all. */
function modest() {
  const gl = document.createElement('canvas').getContext('webgl2');
  const about = gl?.getExtension('WEBGL_debug_renderer_info');
  const name = about ? gl.getParameter(about.UNMASKED_RENDERER_WEBGL) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return /Intel.*\b(U?HD) Graphics|SwiftShader|llvmpipe|Basic Render/i.test(name);
}
const keyName = (code = '') => ({ Space: 'space', ShiftLeft: 'shift', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Enter: 'enter' })[code] ?? code.replace(/^(Key|Digit)/, '').toLowerCase();

/**
 * Puts a game on the page.
 * @param {HTMLElement} home an element with a size
 * @param {object} program a compiled game
 * @param {object} [options]
 * @param {Map} [options.models] from loadFiles
 * @param {Function} [options.loadFile] fetches a file's bytes by name, for recordings
 * @param {Function} [options.connect] opens a room for online play, see room.js
 * @param {number} [options.seed]
 * @param {string} [options.quality] 'low', 'medium' or 'high'; without it the game finds what is smooth
 * @param {boolean} [options.quiet] starts with the sound off
 * @param {{ text: string, href: string }[]} [options.links] for the pause menu
 *
 * For a game that lives inside a page with its own menus and buttons:
 * @param {boolean} [options.bare] shows the picture alone, and leaves the words, buttons and remembering to the page
 * @param {object} [options.start] what the names in the game's `keep` start as, such as { level: 3 }
 * @param {() => object} [options.inputs] gives what is held down now, such as { move: [0, 1], jump: true }
 * @param {(sim: object) => void} [options.ticked] called after every tick, to read the game with sim.read('score')
 * @returns {object} with ready, restart(values), play(sound, volume, pitch), film(options), sound, paused, sim and stop()
 */
export function playGame(home, program, { models, loadFile, connect, seed, quality, quiet = false, links = [], bare = false, start = null, inputs = null, ticked = null } = {}) {
  const solid = program.bodyGroups.length > 0 || program.view !== null;
  const touch = matchMedia('(pointer: coarse)').matches;
  const store = `koalistic/${program.name}`;
  const settings = { sound: true, quality: 'auto', ...memory.read(`${store}/settings`) };
  if (quiet) settings.sound = false;
  const root = el('div', { className: `koala${touch ? '' : ' k-desk'}${bare ? ' k-bare' : ''}`, tabIndex: 0, ariaLabel: program.name });
  if (!document.getElementById('koala-style')) document.head.append(el('style', { id: 'koala-style', textContent: STYLE }));
  let canvas = el('canvas', { role: 'img', ariaLabel: `${program.name}, the game` });
  const words = el('div', { className: 'k-words' });
  const stats = el('div', { className: 'k-stats' });
  const message = el('div', { className: 'k-message', role: 'status' });
  const hint = el('div', { className: 'k-hint' });
  const cross = el('div', { className: 'k-cross', hidden: true });
  const tags = el('div');
  words.append(stats, message, hint, cross, tags);
  const top = el('div', { className: 'k-top' });
  const pad = el('div', { className: 'k-pad', hidden: true }, el('i'));
  const keys = el('div', { className: 'k-keys' });
  const sheet = el('div', { className: 'k-sheet', hidden: true });
  const wait = el('div', { className: 'k-load k-wait', hidden: true }, el('p', { textContent: 'Getting the picture ready', role: 'status' }));
  root.append(canvas, words, tags, wait, pad, keys, top, sheet);
  home.replaceChildren(root);

  const find = materialFinder(program);
  const audio = createAudio(program, find, loadFile);
  audio.on = settings.sound;
  let renderer = null;
  let sim = null;
  let match = null;
  let me = 0;
  let paused = false;
  let stopped = false;
  let trouble = null;
  let orbit = { turn: 0.6, tilt: 0.35 };
  const operator = createOperator();
  const calm = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  let before = null;
  let now = null;
  let owed = 0;
  let last = 0;
  let seen = !solid; // the picture is ready, so the game can go on
  let tellReady = null;
  const ready = new Promise((done) => (tellReady = done));
  let watch = null; // set while a replay or another page drives the game

  // --- quality ---------------------------------------------------------------------------------
  const guess = touch || modest() ? 'low' : 'medium';
  const pickQuality = () => (qualityNames.includes(settings.quality) ? settings.quality : quality ?? memory.read(`${store}/speed`) ?? guess);
  function openRenderer(name) {
    // A canvas can only ever have one drawing context, so a new quality needs a new canvas.
    const fresh = canvas.cloneNode();
    const other = { canvas: fresh, renderer: createRenderer(fresh, { find, models, quality: name, patient: true }) };
    fresh.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      setTimeout(() => !stopped && canvas === fresh && fresh.isConnected && openRenderer(pickQuality()), 400);
    });
    // The old picture goes on until the new one is ready to take over.
    if (next) forget(next.renderer);
    next = null;
    if (seen && !renderer.gl.isContextLost()) next = other;
    else {
      seen = false;
      changeTo(other);
    }
  }
  let next = null;
  const forget = (r) => r?.gl.getExtension('WEBGL_lose_context')?.loseContext();
  function changeTo(other) {
    const old = renderer;
    canvas.replaceWith(other.canvas);
    ({ canvas, renderer } = other);
    forget(old);
    pace = { sum: 0, n: 0, calm: 0, first: 30 };
  }
  let pace = { sum: 0, n: 0, calm: 0, first: 30 };
  function keepPace(ms) {
    if (settings.quality !== 'auto' || document.hidden || next) return;
    if (pace.first-- > 0) return; // the first pictures are slow on any device
    pace.sum += Math.min(200, ms);
    if (++pace.n < 45) return;
    const mean = pace.sum / pace.n;
    pace.sum = pace.n = 0;
    if (mean > 24) {
      pace.calm = 0;
      if (renderer.scale > 0.62) renderer.scale *= 0.85;
      else {
        const i = qualityNames.indexOf(renderer.quality);
        if (i > 0) {
          memory.write(`${store}/speed`, qualityNames[i - 1]);
          openRenderer(qualityNames[i - 1]);
        } else renderer.scale *= 0.85;
      }
    } else if (mean < 17.5 && renderer.scale < 1 && ++pace.calm > 6) {
      renderer.scale /= 0.92;
      pace.calm = 0;
    }
  }

  // --- inputs -------------------------------------------------------------------------------------
  const plan = keyPlan(program.controls);
  const down = new Set();
  const pressed = new Set(); // buttons tapped since the last tick, so quick taps still count
  const held = new Map(); // on-screen buttons by finger
  const stickNames = program.controls.filter((c) => c.kind === 'stick').map((c) => c.name);
  const turnName = program.controls.find((c) => c.kind === 'turn')?.name;
  const thumb = { id: null, x: 0, y: 0, dx: 0, dy: 0 };
  const drag = { id: null, x: 0, y: 0 };
  let turned = [0, 0];
  let mouse = false;

  const buttons = new Map();
  for (const { name, kind } of program.controls) {
    if (kind !== 'button') continue;
    const b = el('button', { type: 'button', className: 'k-key', textContent: name.replaceAll('_', ' ') });
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    b.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      b.setPointerCapture(e.pointerId);
      wake();
      held.set(e.pointerId, name);
      pressed.add(name);
      b.classList.add('down');
    });
    const up = (e) => {
      held.delete(e.pointerId);
      b.classList.remove('down');
    };
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(end, up);
    buttons.set(name, b);
    keys.append(b);
  }
  // One button and nothing else: the whole screen is the button.
  const tapAnywhere = program.controls.length === 1 && program.controls[0].kind === 'button' ? program.controls[0].name : null;
  keys.hidden = !touch || tapAnywhere !== null;
  const stick = touch && stickNames.length > 0;
  pad.hidden = !stick;

  function wake() {
    if (settings.sound) audio.start();
  }
  const scale = () => 2.6 / Math.max(300, Math.min(root.clientWidth, root.clientHeight));
  root.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, .k-sheet')) return;
    e.preventDefault();
    root.focus({ preventScroll: true });
    wake();
    const box = root.getBoundingClientRect();
    if (tapAnywhere) {
      held.set(e.pointerId, tapAnywhere);
      pressed.add(tapAnywhere);
      return;
    }
    if (e.pointerType === 'mouse') {
      mouse = true;
      for (const [name] of buttons) {
        if (!MOUSE.has(name) || e.button !== 0) continue;
        held.set(e.pointerId, name);
        pressed.add(name);
      }
      if (turnName && document.pointerLockElement !== root) root.requestPointerLock?.()?.catch?.(() => {});
    }
    if (stick && thumb.id === null && e.clientX - box.left < box.width * 0.5) {
      Object.assign(thumb, { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 });
      pad.style.left = `${e.clientX - box.left - 66}px`;
      pad.style.bottom = `${box.bottom - e.clientY - 66}px`;
    } else if (drag.id === null) Object.assign(drag, { id: e.pointerId, x: e.clientX, y: e.clientY });
  });
  const onMove = (e) => {
    if (e.pointerId === thumb.id) {
      const [x, y] = [e.clientX - thumb.x, e.clientY - thumb.y];
      const l = Math.max(1, Math.hypot(x, y) / 52);
      thumb.dx = x / 52 / l;
      thumb.dy = y / 52 / l;
      pad.firstChild.style.transform = `translate(${thumb.dx * 46}px, ${thumb.dy * 46}px)`;
      return;
    }
    const locked = document.pointerLockElement === root;
    if (!locked && e.pointerId !== drag.id) return;
    const [x, y] = locked ? [e.movementX, e.movementY] : [e.clientX - drag.x, e.clientY - drag.y];
    drag.x = e.clientX;
    drag.y = e.clientY;
    const k = locked ? 0.0022 : scale();
    if (turnName) turned = [turned[0] + x * k, turned[1] + y * k];
    else {
      orbit = { turn: orbit.turn - x * k, tilt: Math.min(1.45, Math.max(-0.25, orbit.tilt + y * k)) };
    }
  };
  const onUp = (e) => {
    held.delete(e.pointerId);
    if (e.pointerId === thumb.id) {
      Object.assign(thumb, { id: null, dx: 0, dy: 0 });
      pad.firstChild.style.transform = '';
      pad.style.left = '';
      pad.style.bottom = '';
    }
    if (e.pointerId === drag.id) drag.id = null;
  };
  const onKey = (on) => (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
    if (!root.isConnected || (document.activeElement !== document.body && !root.contains(document.activeElement))) return;
    if (on && e.code === 'Escape' && !bare) return void menu();
    if (inputs) return;
    const used = [...plan.values()].some((c) => c.includes(e.code)) || (stickNames.length && /^(Arrow|Key[WASD])/.test(e.code));
    if (!used || !sheet.hidden) return;
    e.preventDefault();
    if (on) {
      wake();
      if (!e.repeat) for (const [name, codes] of plan) if (codes.includes(e.code)) pressed.add(name);
      down.add(e.code);
    } else down.delete(e.code);
  };
  const letGo = () => {
    down.clear();
    held.clear();
    pressed.clear();
    Object.assign(thumb, { id: null, dx: 0, dy: 0 });
    drag.id = null;
    pad.firstChild.style.transform = '';
    for (const b of buttons.values()) b.classList.remove('down');
  };
  const onHide = () => {
    letGo();
    if (document.hidden) audio.pause();
    else audio.resume();
    last = 0;
  };
  const [keyDown, keyUp] = [onKey(true), onKey(false)];
  const block = (e) => {
    // A touch that is stopped here never becomes a tap, so the menus and round buttons are left alone.
    if (!e.target.closest?.('.k-sheet, .k-top')) e.preventDefault();
  };
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', onUp);
  addEventListener('pointercancel', onUp);
  addEventListener('keydown', keyDown);
  addEventListener('keyup', keyUp);
  addEventListener('blur', letGo);
  document.addEventListener('visibilitychange', onHide);
  root.addEventListener('contextmenu', (e) => e.preventDefault());
  root.addEventListener('touchstart', block, { passive: false });
  root.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });

  function readInputs() {
    const g = [...(navigator.getGamepads?.() ?? [])].find((p) => p?.connected);
    const dead = (v) => (Math.abs(v) < 0.16 ? 0 : (v - Math.sign(v) * 0.16) / 0.84);
    const out = {};
    const fingers = new Set(held.values());
    let n = 0;
    for (const { name, kind } of program.controls) {
      if (kind === 'button') {
        const b = g?.buttons[[0, 2, 1, 3, 5, 4, 7, 6][n++]];
        out[name] = pressed.has(name) || fingers.has(name) || plan.get(name).some((c) => down.has(c)) || Boolean(b?.pressed);
      } else if (kind === 'stick') {
        const first = name === stickNames[0];
        const k = (codes) => (codes.some((c) => down.has(c)) ? 1 : 0);
        const arrows = !first || stickNames.length === 1;
        let x = first ? k(arrows ? ['KeyD', 'ArrowRight'] : ['KeyD']) - k(arrows ? ['KeyA', 'ArrowLeft'] : ['KeyA']) : k(['ArrowRight']) - k(['ArrowLeft']);
        let y = first ? k(arrows ? ['KeyW', 'ArrowUp'] : ['KeyW']) - k(arrows ? ['KeyS', 'ArrowDown'] : ['KeyS']) : k(['ArrowUp']) - k(['ArrowDown']);
        if (first) [x, y] = [x + thumb.dx, y - thumb.dy];
        if (g) [x, y] = [x + dead(g.axes[first ? 0 : 2] ?? 0), y - dead(g.axes[first ? 1 : 3] ?? 0)];
        const l = Math.max(1, Math.hypot(x, y));
        out[name] = [x / l, y / l];
      } else {
        const [x, y] = turned;
        const pull = g ? [dead(g.axes[2] ?? 0) * 0.05, dead(g.axes[3] ?? 0) * 0.04] : [0, 0];
        out[name] = [x + pull[0], y + pull[1]];
      }
    }
    return out;
  }
  const usedInputs = () => {
    pressed.clear();
    turned = [0, 0];
  };

  // --- running the game --------------------------------------------------------------------------------
  function begin(game, online = null) {
    sim = game;
    match = online;
    me = online?.me ?? 0;
    trouble = null;
    tape = [];
    operator.reset();
    before = now = null;
    owed = 0;
    letGo();
    if (solid && !renderer) openRenderer(pickQuality());
    if (solid) for (const note of missingMoves(sim.scene(me), models)) console.warn(`Koalistic: ${note}`);
  }
  let given = start; // values for `keep`, from the page the game is part of
  const fresh = () => createSim(program, { seed: seed ?? (Date.now() % 1e9), kept: { ...memory.read(`${store}/kept`), ...given }, models });
  function restart(values = given) {
    if (match) return;
    given = values;
    begin(fresh());
  }
  let saved = '';
  function remember() {
    if (!program.keep.length || match || bare) return; // a page that starts the game its own way also does the remembering
    const text = JSON.stringify(sim.kept());
    if (text === saved) return;
    saved = text;
    memory.write(`${store}/kept`, JSON.parse(text));
  }

  // The last half minute is remembered as copies of the game with what was pressed since, for making films.
  let tape = [];
  function record(inputs) {
    if (!tape.length || tape.at(-1).frames.length >= program.rate * 10) {
      tape.push({ from: sim.fork(), frames: [], songs: audio.songs });
      if (tape.length > 4) tape.shift();
    }
    tape.at(-1).frames.push(packFrame(program, inputs));
  }

  function oneTick(inputs) {
    if (match) {
      if (!match.tick(inputs)) return false;
      sim = match.sim;
    } else {
      record(inputs);
      sim.step(inputs);
    }
    audio.events(sim.events);
    for (const e of sim.events) {
      if (e.do === 'lightning') renderer?.strikeDown(e);
      if (e.do !== 'break' && e.do !== 'blast') continue;
      renderer?.burst(e);
      operator.jolt(e);
    }
    if (sim.state.world) {
      audio.touch(sim.state.world);
      const { memory: m, physics } = sim.state.world;
      for (const k of m.knocks.slice(0, 6)) renderer?.strike(k.at, physics.bodies[k.a].material.name, physics.bodies[k.b].material.name, k.speed);
    }
    return true;
  }

  const lerp = (a, b, t) => a + (b - a) * t;
  const between = (a, b, t) => a.map((v, i) => lerp(v, b[i], t));
  const turnBetween = (a, b, t) => {
    const s = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0 ? -1 : 1;
    const q = a.map((v, i) => lerp(v, b[i] * s, t));
    const l = Math.hypot(...q) || 1;
    return q.map((v) => v / l);
  };
  /** The scene part-way between two ticks, so that slow ticks still look smooth. */
  function blend(a, b, t) {
    if (!a || t >= 1) return b;
    const old = new Map(a.bodies.map((o) => [o.id, o]));
    const near = (p, q) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) < 3;
    const move = (o, w) => (w && near(w.position, o.position) ? { ...o, position: between(w.position, o.position, t), facing: turnBetween(w.facing, o.facing, t) } : o);
    const camera = b.camera.kind === 'look' && a.camera.kind === 'look' && near(a.camera.eye, b.camera.eye)
      ? { kind: 'look', eye: between(a.camera.eye, b.camera.eye, t), target: between(a.camera.target, b.camera.target, t) }
      : b.camera.kind === 'chase' && a.camera.kind === 'chase' && near(a.camera.position, b.camera.position)
        ? { ...b.camera, position: between(a.camera.position, b.camera.position, t), facing: turnBetween(a.camera.facing, b.camera.facing, t) }
        : b.camera;
    return {
      ...b, camera, time: lerp(a.time, b.time, t),
      bodies: b.bodies.map((o) => move(o, old.get(o.id))),
      pieces: a.pieces.length === b.pieces.length ? b.pieces.map((o, i) => move(o, a.pieces[i])) : b.pieces,
      water: b.water && { ...b.water, time: lerp(a.water?.time ?? b.water.time, b.water.time, t) },
    };
  }

  function showWords(scene) {
    const w = sim.words(me);
    const text = JSON.stringify(w);
    if (text !== shown) {
      shown = text;
      stats.replaceChildren(
        ...w.stats.map((s) => el('div', { className: 'k-stat' }, el('span', { textContent: s.name }), el('b', { textContent: s.value }))),
        ...w.bars.map((b) => {
          const bar = el('div', { className: 'k-bar' }, el('span', { textContent: b.name }), el('i'));
          bar.style.setProperty('--share', b.amount);
          if (b.color) bar.style.setProperty('--paint', b.color);
          return bar;
        }),
      );
      message.textContent = w.message ?? '';
      hint.textContent = w.hint ?? '';
      cross.hidden = !w.crosshair;
    }
    const list = scene?.tags ?? [];
    while (tags.children.length < list.length) tags.append(el('div', { className: 'k-tag' }));
    [...tags.children].forEach((t, i) => {
      const at = list[i] && renderer?.project(list[i].at);
      t.hidden = !at;
      if (!at) return;
      if (t.textContent !== list[i].text) t.textContent = list[i].text;
      t.style.transform = `translate(${at[0] * root.clientWidth}px, ${at[1] * root.clientHeight}px) translate(-50%, -100%)`;
    });
  }
  let shown = '';

  function frame(t) {
    if (stopped) return;
    requestAnimationFrame(frame);
    if (!sim || filming) return;
    const gap = last ? t - last : 16;
    last = t;
    const dt = Math.min(0.25, gap / 1000);
    const tick = 1 / program.rate;
    const running = (seen || match) && !trouble && (!paused || match) && (sheet.hidden || match);
    if (watch) watch(dt);
    else if (running) {
      owed = Math.min(owed + dt, match ? 0.25 : 0.1);
      const held = inputs ? inputs() : readInputs();
      let used = false;
      while (owed >= tick) {
        if (!oneTick(used ? { ...held, ...(turnName ? { [turnName]: [0, 0] } : {}) } : held)) {
          owed = 0;
          break;
        }
        owed -= tick;
        used = true;
        ticked?.(sim);
        if (solid) [before, now] = [now, sim.scene(me)];
      }
      if (used) usedInputs();
      if (used && sim.state.trouble) {
        trouble = explain(sim.problem(), sim.seconds);
        remember();
        showTrouble();
      }
    }
    if (sim.tick % 30 === 0) remember();
    try {
      draw(dt, running);
    } catch (e) {
      tellReady(Promise.reject(e));
      throw e;
    }
    if (solid && seen && running) keepPace(gap);
  }

  function draw(dt, running) {
    const sharp = Math.min(devicePixelRatio || 1, solid ? (touch ? 1.6 : 1.5) : 2);
    const [w, h] = [Math.round(root.clientWidth * sharp), Math.round(root.clientHeight * sharp)];
    if (!w || !h) return;
    if (next?.renderer.gl.isContextLost()) next = null;
    if (next?.renderer.prepare(now ??= sim.scene(me))) {
      changeTo(next);
      next = null;
    }
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    if (!solid) {
      sim.draw(createSurface(canvas.getContext('2d'), w, h), me);
      showWords(null);
      tellReady();
      return;
    }
    now ??= sim.scene(me);
    const scene = running && !watch ? blend(before, now, Math.min(1, owed * program.rate)) : now;
    if (!seen) {
      seen = renderer.prepare(scene);
      wait.hidden = seen;
      if (!seen) return;
    }
    operator.follow(scene, dt, sim, orbit);
    renderer.render(scene, operator.view(performance.now() / 1000, calm), dt);
    audio.frame(scene, operator.eye, operator.forward, dt, sim.state.world);
    showWords(scene);
    tellReady();
  }

  // --- menus ------------------------------------------------------------------------------------------------
  function open(...children) {
    letGo();
    document.exitPointerLock?.();
    const card = el('div', { className: 'k-card', role: 'dialog', ariaModal: 'true' }, ...children);
    sheet.replaceChildren(card);
    sheet.hidden = false;
    card.querySelector('.k-go, button')?.focus({ preventScroll: true });
    return card;
  }
  function close() {
    sheet.hidden = true;
    last = 0;
    root.focus({ preventScroll: true });
  }
  const button = (text, go, main = false) => {
    const b = el('button', { type: 'button', className: main ? 'k-go' : '', textContent: text });
    b.addEventListener('click', () => {
      wake();
      go();
    });
    return b;
  };
  function menu() {
    if (!sheet.hidden) return void (sheet.dataset.stay ? null : close());
    delete sheet.dataset.stay;
    const list = [el('h2', { textContent: program.name }), button('Keep playing', close, true)];
    if (!match) list.push(button('Start again', () => (restart(), close())));
    if (solid) {
      const pick = el('select');
      for (const [v, text] of [['auto', 'Automatic'], ['low', 'Fast'], ['medium', 'Balanced'], ['high', 'Best looking']]) pick.append(el('option', { value: v, textContent: text, selected: settings.quality === v }));
      pick.addEventListener('change', () => {
        settings.quality = pick.value;
        memory.write(`${store}/settings`, settings);
        openRenderer(pickQuality());
      });
      list.push(el('label', {}, 'Picture', pick), button('Save a picture', savePicture));
    }
    if (!match && tape.length && canFilm()) list.push(button('Make a film', filmSheet));
    const help = program.controls.filter((c) => c.kind === 'button').map((c) => `${c.name.replaceAll('_', ' ')}: ${plan.get(c.name).slice(0, 1).map(keyName)}`);
    if (stickNames.length) help.unshift('move: WASD or arrows');
    if (turnName) help.push('look: mouse');
    if (!touch && help.length) list.push(el('p', { textContent: help.join('   ') }));
    if (links.length) list.push(el('p', { className: 'k-links' }, ...links.map((l) => el('a', { href: l.href, textContent: l.text }))));
    open(...list);
  }
  function savePicture() {
    draw(0, false);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = el('a', { href: URL.createObjectURL(blob), download: `${program.name}.png` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
    close();
  }
  /** A film of the last seconds, drawn again picture by picture at the best quality. */
  let filming = false;
  function filmSheet() {
    const took = tape.reduce((s, t) => s + t.frames.length, 0) / program.rate;
    const choose = (name, list) => {
      const pick = el('select');
      for (const [value, textContent] of list) pick.append(el('option', { value, textContent }));
      return [pick, el('label', {}, name, pick)];
    };
    const lengths = [10, 20, 30].filter((s, i) => i === 0 || took > s - 5);
    const [long, longLine] = choose('Length', lengths.map((s) => [s, `Last ${Math.min(s, Math.max(1, Math.round(took)))} seconds`]));
    const [shape, shapeLine] = choose('Shape', [['wide', 'Wide'], ['tall', 'Tall'], ['square', 'Square']]);
    if (root.clientHeight > root.clientWidth) shape.value = 'tall';
    const named = el('input', { type: 'checkbox', checked: true });
    open(el('h2', { textContent: 'Make a film' }), longLine, shapeLine, el('label', {}, 'Show the name of the game', named), button('Make it', () => shoot(Number(long.value), shape.value, named.checked), true), button('Back', () => (close(), menu())));
  }
  /** Films the last seconds. Gives null when stopped. */
  function filmed({ seconds = 10, shape = 'wide', title = '', progress, quit = () => false, ...more } = {}) {
    const want = Math.round(Math.min(seconds, tape.reduce((s, t) => s + t.frames.length, 0) / program.rate) * program.rate);
    if (!(want > 0)) throw new Error('There is nothing to film yet. Play for a few seconds first');
    let first = tape.length - 1;
    for (let have = tape[first].frames.length; have < want + program.rate * 2 && first > 0;) have += tape[--first].frames.length;
    const frames = tape.slice(first).flatMap((t) => t.frames);
    return makeFilm(program, {
      sim: tape[first].from.fork(), frames, before: frames.length - want, songs: tape[first].songs, models, find, loadFile, orbit: { ...orbit }, me,
      ...plansFor(shape), quality: touch ? 'medium' : 'high', title, progress, stopped: () => quit() || stopped, ...more,
    });
  }
  async function shoot(seconds, shape, named) {
    let quit = false;
    filming = true;
    sheet.dataset.stay = '1';
    const bar = el('progress', { max: 1, value: 0 });
    const status = el('p', { textContent: 'Getting ready', role: 'status' });
    const done = () => {
      filming = false;
      delete sheet.dataset.stay;
      close();
    };
    open(el('h2', { textContent: 'Making your film' }), bar, status, button('Stop', () => (quit = true)));
    try {
      const film = await filmed({ seconds, shape, title: named ? program.name : '', quit: () => quit, progress(share, words) {
        bar.value = share;
        status.textContent = words;
      } });
      if (!film) return done();
      const file = new File([film.bytes], `${program.name}.mp4`, { type: 'video/mp4' });
      const url = URL.createObjectURL(file);
      const show = el('video', { src: url, controls: true, playsInline: true, loop: true });
      const keep = () => el('a', { href: url, download: file.name }).click();
      const leave = () => (URL.revokeObjectURL(url), done());
      const share = navigator.canShare?.({ files: [file] }) ? [button('Share it', () => navigator.share({ files: [file], title: program.name }).catch(() => {}), true)] : [];
      open(el('h2', { textContent: 'Your film' }), show, ...share, button('Save it', keep, !share.length), button('Keep playing', leave));
    } catch (e) {
      console.error(e);
      open(el('h2', { textContent: 'That didn\'t work' }), el('p', { textContent: e.message }), button('Keep playing', done, true));
    }
    return undefined;
  }
  function showTrouble() {
    sheet.dataset.stay = '1';
    open(el('h2', { textContent: 'The game ran into a problem' }), el('p', { textContent: trouble }), button('Start again', () => {
      delete sheet.dataset.stay;
      restart();
      close();
    }, true));
  }

  const soundButton = el('button', { type: 'button', className: 'k-round', ariaLabel: 'Sound' });
  const showSound = () => {
    soundButton.innerHTML = icon(settings.sound ? 'on' : 'off');
    soundButton.setAttribute('aria-pressed', settings.sound);
  };
  soundButton.addEventListener('click', () => {
    settings.sound = !settings.sound;
    memory.write(`${store}/settings`, settings);
    audio.on = settings.sound;
    wake();
    showSound();
  });
  showSound();
  const menuButton = el('button', { type: 'button', className: 'k-round', ariaLabel: 'Pause and settings', innerHTML: icon('menu') });
  menuButton.addEventListener('click', menu);
  top.append(soundButton, menuButton);

  // --- playing online --------------------------------------------------------------------------------------------
  function lobby(first) {
    sheet.dataset.stay = '1';
    const alone = button('Practise alone', () => {
      delete sheet.dataset.stay;
      begin(fresh());
      close();
    });
    const note = el('p', { textContent: `A game for ${program.players} players.` });
    if (!connect) return void open(el('h2', { textContent: program.name }), note, el('p', { textContent: 'To play together, one of you runs "koalistic play" and shares the address it shows.' }), alone);
    const join = (code) => {
      const status = el('p', { textContent: 'Connecting…', role: 'status' });
      const card = open(el('h2', { textContent: 'Waiting for players' }), el('div', { className: 'k-code', textContent: code || '····' }), status);
      const cancel = button('Cancel', () => (room.close(), lobby()));
      const room = connect(code, program, {
        lobby({ code: made, count, host }) {
          card.querySelector('.k-code').textContent = made;
          status.textContent = `${count} of ${program.players} here. Others can join with this code.`;
          if (host && !card.querySelector('.k-go')) card.insertBefore(button('Start now', () => room.start(), true), cancel);
        },
        start(details) {
          delete sheet.dataset.stay;
          const online = createMatch(createSim(program, { seed: details.seed, models }), { me: details.me, present: details.present, send: room.send });
          room.match = online;
          begin(online.sim, online);
          close();
        },
        over(why) {
          match = null;
          sheet.dataset.stay = '1';
          open(el('h2', { textContent: 'The connection ended' }), el('p', { textContent: why }), button('Back', () => lobby(), true));
        },
      });
      card.append(cancel);
    };
    const box = el('input', { placeholder: 'Code', ariaLabel: 'Room code', autocapitalize: 'characters', autocomplete: 'off', maxLength: 6, value: first ?? '' });
    open(el('h2', { textContent: program.name }), note, button('Make a room', () => join(''), true), el('label', {}, 'Or join a friend', box), button('Join', () => box.value.trim() && join(box.value.trim().toUpperCase())), alone);
    return undefined;
  }

  try {
    begin(fresh());
    if (program.players > 1 && !quiet) lobby(new URLSearchParams(location.search).get('room'));
    requestAnimationFrame(frame);
  } catch (e) {
    root.append(el('div', { className: 'k-load' }, el('p', { textContent: e.message })));
    console.error(e);
  }

  return {
    root,
    /** Settles once the first picture shows. Getting it ready can take a new device some seconds. */
    ready,
    /** Starts again, with other values for `keep` if you give some. */
    restart,
    canFilm: canFilm(),
    /** Plays one of the game's own sounds, such as for a button in the page. */
    play(sound, volume = 1, pitch = 1) {
      audio.events([{ do: 'play', sound, volume, pitch }]);
    },
    /** Films the last seconds of play: { seconds, shape: 'wide' | 'tall' | 'square', title, progress(share, words), quit() }. */
    async film(options) {
      filming = true;
      try {
        return await filmed(options);
      } finally {
        filming = false;
        last = 0;
      }
    },
    get sound() {
      return audio.on;
    },
    set sound(v) {
      settings.sound = audio.on = v;
      if (v) audio.start();
    },
    get sim() {
      return sim;
    },
    get renderer() {
      return renderer;
    },
    /** Lets something else drive the game, such as a replay. Give null to hand it back. */
    watch(fn) {
      watch = fn;
    },
    /** Shows a different game in progress. */
    show(game) {
      begin(game);
    },
    /** Tells the picture that the game has moved while something else drives it. */
    refresh() {
      if (solid) [before, now] = [now, sim.scene(me)];
    },
    set paused(v) {
      paused = v;
    },
    stop() {
      stopped = true;
      remember();
      audio.pause();
      removeEventListener('pointermove', onMove);
      removeEventListener('pointerup', onUp);
      removeEventListener('pointercancel', onUp);
      removeEventListener('keydown', keyDown);
      removeEventListener('keyup', keyUp);
      removeEventListener('blur', letGo);
      document.removeEventListener('visibilitychange', onHide);
      forget(next?.renderer);
      forget(renderer);
      root.remove();
    },
  };
}

/** Loads the models and recordings a game needs. `get` fetches a file's bytes by name. */
export async function loadFiles(program, get) {
  const { readModel, decodePictures } = await import('./glb.js');
  const models = new Map();
  await Promise.all(program.files.map(async (f) => {
    if (/\.glb$/i.test(f)) models.set(f, await decodePictures(readModel(await get(f))));
    if (/\.land$/i.test(f)) addSurvey(f, await readLand(await get(f)));
    if (/\.csv$/i.test(f)) addTable(f, new TextDecoder().decode(await get(f)));
  }));
  return models;
}
