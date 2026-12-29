import { compile, createSim, createSurface, explain, formatDiagnostic, readReplay } from '../src/index.js';

const $ = (id) => document.getElementById(id);
const code = $('code');
const stage = $('stage');
const report = $('report');
const controls = $('controls');
const status = $('status');
const picker = $('example');
const hunt = $('hunt');

const KEYS = {
  left: ['ArrowLeft', 'a'], right: ['ArrowRight', 'd'], up: ['ArrowUp', 'w'], down: ['ArrowDown', 's'],
  jump: [' ', 'ArrowUp', 'w'], boost: ['Shift'], kick: [' '], tilt_left: ['ArrowLeft', 'a'], tilt_right: ['ArrowRight', 'd'],
};
const KEY_LABEL = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', ' ': 'space', Shift: 'shift' };

let program = null;
let sim = null;
let film = null; // a replay being shown, or null while someone is playing
let held = {};
let clock = 0;
let last = 0;
let job = 0;
let worker = null;

const element = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};

function keysFor(name, i) {
  return KEYS[name] ?? [String(i + 1)];
}

function buildControls() {
  controls.replaceChildren(...program.inputs.map((name, i) => {
    const button = element('button', { type: 'button', className: 'hold' }, name.replaceAll('_', ' '), element('kbd', {}, KEY_LABEL[keysFor(name, i)[0]] ?? keysFor(name, i)[0]));
    const press = (on) => (e) => {
      e.preventDefault();
      if (on) takeOver();
      held[name] = on;
      button.classList.toggle('down', on);
    };
    button.addEventListener('pointerdown', (e) => {
      button.setPointerCapture(e.pointerId);
      press(true)(e);
    });
    for (const end of ['pointerup', 'pointercancel', 'lostpointercapture']) button.addEventListener(end, press(false));
    button.addEventListener('contextmenu', (e) => e.preventDefault());
    return button;
  }));
}

function takeOver() {
  if (film) restart();
}

function restart() {
  film = null;
  held = {};
  clock = 0;
  if (program) sim = createSim(program);
  if (program) status.textContent = program.inputs.length ? 'Your turn. Hold the buttons, or use the keys shown on them.' : 'This game plays itself.';
}

function load() {
  const { diagnostics, program: next } = compile(code.value);
  job++;
  hunt.disabled = !next;
  report.replaceChildren(...diagnostics.map((d) => element('pre', { className: d.severity }, formatDiagnostic(d, code.value, 'game.koala'))));
  if (!next) {
    status.textContent = 'Fix the error below and the game starts again.';
    program = null;
    return;
  }
  program = next;
  buildControls();
  restart();
}

function show(replay) {
  film = { masks: readReplay(program, replay), at: 0, pause: 0, replay };
  sim = createSim(program, { seed: replay.seed });
  clock = 0;
  status.textContent = `Replay of "${replay.bug.label}", ${(replay.ticks / program.rate).toFixed(2)} s long, slowed down.`;
}

function advance(seconds) {
  if (!film) {
    clock = Math.min(clock + seconds, 0.1);
    while (clock >= 1 / program.rate) {
      sim.step(held);
      clock -= 1 / program.rate;
    }
    return;
  }
  if (film.at >= film.masks.length) {
    film.pause += seconds;
    if (film.pause > 1.4) show(film.replay);
    return;
  }
  const slow = film.masks.length / program.rate < 3 ? 0.35 : 1;
  clock = Math.min(clock + seconds * slow, 0.1);
  while (clock >= 1 / program.rate && film.at < film.masks.length) {
    sim.stepMask(film.masks[film.at++]);
    clock -= 1 / program.rate;
  }
  const mask = film.masks[Math.min(film.at, film.masks.length - 1)];
  [...controls.children].forEach((b, i) => b.classList.toggle('down', (mask & (1 << i)) !== 0));
}

function frame(now) {
  const seconds = Math.min((now - last) / 1000, 0.1);
  last = now;
  const wide = Math.round(stage.clientWidth * Math.min(devicePixelRatio, 2));
  const high = Math.round(wide * 0.6);
  if (wide && (stage.width !== wide || stage.height !== high)) [stage.width, stage.height] = [wide, high];
  if (sim && program && wide) {
    advance(seconds);
    const ctx = stage.getContext('2d');
    ctx.clearRect(0, 0, wide, high);
    sim.draw(createSurface(ctx, wide, high));
  }
  requestAnimationFrame(frame);
}

function sendBots() {
  if (!program) return;
  const id = ++job;
  hunt.disabled = true;
  hunt.textContent = 'Bots are playing…';
  worker?.terminate();
  worker = new Worker(new URL('./bots.js', import.meta.url), { type: 'module' });
  const done = (children) => {
    hunt.disabled = false;
    hunt.textContent = 'Send in the bots';
    if (id === job) report.replaceChildren(...children);
  };
  worker.onerror = () => done([element('p', { className: 'bad' }, 'The bots could not start in this browser. Try the command line instead.')]);
  worker.onmessage = ({ data }) => {
    if (data.failed) return done([element('p', { className: 'bad' }, data.failed)]);
    done(describe(data));
    if (id === job && data.found.bugs.length) show(data.found.bugs[0].replay);
    return undefined;
  };
  worker.postMessage({ id, source: code.value });
}

function describe({ playtests, found, rate, took }) {
  const minutes = found.ticks / rate / 60;
  const played = minutes >= 90 ? `${(minutes / 60).toFixed(1)} hours` : `${Math.round(minutes)} minutes`;
  const lines = [element('p', { className: 'summary' }, `${found.bots} bots played ${played} of this game in ${Math.max(0.01, took / 1000).toFixed(2)} seconds.`)];
  for (const bug of found.bugs) {
    const watch = element('button', { type: 'button', className: 'watch' }, 'Watch it again');
    watch.addEventListener('click', () => show(bug.replay));
    const steps = bug.replay.tape.slice(0, 6).map(([inputs, n]) => `${inputs ? `hold ${inputs.replaceAll('+', ' + ')}` : 'wait'} for ${n} tick${n === 1 ? '' : 's'}`).join(', then ');
    lines.push(element('div', { className: 'bug' },
      element('strong', {}, `Bug: ${explain(bug)}.`),
      element('span', {}, `${bug.bots} bots hit it. The shortest way there: ${steps}${bug.replay.tape.length > 6 ? ', and a few more steps' : ''}.`),
      watch));
  }
  if (!found.bugs.length) lines.push(element('p', { className: 'good' }, 'No broken rules found.'));
  for (const g of found.goals) {
    lines.push(element('p', { className: g.reached ? 'good' : 'bad' }, g.reached
      ? `Goal "${g.label}": reached by ${g.reached} of ${found.bots} bots.`
      : `Goal "${g.label}": no bot got there. It may be impossible, or just hard for bots.`));
  }
  for (const t of playtests) lines.push(element('p', { className: t.ok ? 'good' : 'bad' }, `Playtest "${t.label}" ${t.ok ? 'passed' : `failed: ${t.message}`}.`));
  return lines;
}

async function open(name) {
  try {
    const response = await fetch(`examples/${name}.koala`);
    if (!response.ok) throw new Error(String(response.status));
    code.value = await response.text();
    load();
  } catch {
    status.textContent = 'That example did not load. Check your connection and try again.';
  }
}

let typing;
code.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(load, 350);
});
picker.addEventListener('change', () => open(picker.value));
hunt.addEventListener('click', sendBots);
$('restart').addEventListener('click', () => program && restart());

const setKey = (on) => (e) => {
  if (!program || e.target === code || e.target.closest?.('button, select, a') || e.metaKey || e.ctrlKey || e.altKey) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  program.inputs.forEach((name, i) => {
    if (!keysFor(name, i).includes(key)) return;
    e.preventDefault();
    if (on && !e.repeat) takeOver();
    held[name] = on;
    controls.children[i]?.classList.toggle('down', on);
  });
};
addEventListener('keydown', setKey(true));
addEventListener('keyup', setKey(false));
addEventListener('blur', () => {
  held = {};
});

open(picker.value);
requestAnimationFrame(frame);
