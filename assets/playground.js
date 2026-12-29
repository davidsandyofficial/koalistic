// The home page: games that start inside their picture, balls to knock on, and the playground.
import { compile, createSim, explain, formatDiagnostic, readReplay } from '../src/index.js';
import { MATERIALS } from '../src/materials.js';
import { loadFiles, playGame } from '../src/player.js';
import { RATE, strike } from '../src/synth.js';

const $ = (id) => document.getElementById(id);
const element = (tag, props = {}, ...children) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...children);
  return el;
};
const sourceOf = async (name) => {
  const response = await fetch(`examples/${name}.koala`);
  if (!response.ok) throw new Error(String(response.status));
  return response.text();
};
const get = async (file) => (await fetch(`examples/${file}`)).arrayBuffer();
const start = async (home, program, options) => playGame(home, program, { models: await loadFiles(program, get), loadFile: get, ...options });

// --- the picture at the top becomes the game ------------------------------------------------
let front = null;
$('begin').addEventListener('click', async () => {
  const home = $('front');
  $('begin').disabled = true;
  $('begin').textContent = 'Starting…';
  try {
    const { program } = compile(await sourceOf('outback-rally'));
    playground?.stop();
    playground = null;
    home.classList.add('live');
    $('begin').hidden = true;
    front = await start($('front-game'), program, { links: [{ text: 'Play full screen', href: 'play.html?game=outback-rally' }] });
    home.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } catch {
    home.classList.remove('live');
    $('begin').hidden = $('begin').disabled = false;
    $('begin').textContent = 'It didn\'t load. Try again';
  }
});

// --- balls to knock on ------------------------------------------------------------------------
let sound = null;
const knock = (name) => {
  const m = MATERIALS.get(name);
  for (const b of $('shelf').querySelectorAll('button')) b.setAttribute('aria-pressed', b.value === name);
  const cube = m.density >= 1000 ? `${(m.density / 1000).toFixed(1)} tonnes` : `${m.density} kg`;
  $('about').replaceChildren(
    element('code', {}, `material = ${name}`),
    element('span', {}, `A one-metre cube weighs ${cube}. It keeps ${Math.round(m.bounce * 100)}% of its speed when it bounces, and slides ${m.friction >= 0.7 ? 'badly' : m.friction <= 0.42 ? 'easily' : 'a little'}${m.metal ? ', and light reflects off it the way it does off metal' : m.clear ? ', and light bends through it' : ''}.`),
  );
  sound ??= new (window.AudioContext ?? window.webkitAudioContext)();
  sound.resume();
  const data = strike(m, 0.23, { rate: RATE });
  const buffer = sound.createBuffer(1, data.length, RATE);
  buffer.copyToChannel(data instanceof Float32Array ? data : Float32Array.from(data), 0);
  const play = sound.createBufferSource();
  const volume = sound.createGain();
  volume.gain.value = 0.7;
  play.buffer = buffer;
  play.connect(volume).connect(sound.destination);
  play.start();
};
$('shelf').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) knock(b.value);
});

// --- the playground ----------------------------------------------------------------------------------
const code = $('code');
const stage = $('stage');
const cover = $('cover');
const report = $('report');
const status = $('status');
const picker = $('example');
const hunt = $('hunt');
const touch = matchMedia('(pointer: coarse)').matches;
let program = null;
let playground = null;
let film = null; // a replay being shown, or null while someone is playing
let turn = 0; // the newest game to start
let job = 0; // the newest question for the bots
let worker = null;
let near = false;

const YOURS = 'Your turn. Change the code and the game starts again.';
function endFilm() {
  if (!film) return;
  film = null;
  playground?.watch(null);
  playground?.restart();
  status.textContent = YOURS;
}

/** Runs the game that is in the editor, but only once it can be seen. */
async function launch() {
  film = null;
  if (!program || !near || front) return;
  const now = ++turn;
  playground?.stop();
  playground = null;
  stage.classList.toggle('deep', program.bodyGroups.length > 0);
  try {
    const next = await start(stage, program, { quiet: true, quality: 'low' });
    if (now !== turn) return void next.stop();
    playground = next;
    playground.paused = touch && !cover.hidden;
  } catch (e) {
    status.textContent = `This game didn't start: ${e.message}`;
  }
}

function load() {
  const { diagnostics, program: next } = compile(code.value);
  job++;
  hunt.disabled = !next;
  report.replaceChildren(...diagnostics.map((d) => element('pre', { className: d.severity }, formatDiagnostic(d, code.value, 'game.koala'))));
  status.textContent = next ? YOURS : 'Fix the error below and the game starts again.';
  program = next;
  if (next) launch();
}

function show(replay) {
  if (!playground) return;
  const frames = readReplay(program, replay);
  const sim = createSim(program, { seed: replay.seed });
  playground.show(sim);
  playground.paused = false;
  let [at, owed, rest] = [0, 0, 0];
  const slow = frames.length / program.rate < 3 ? 0.35 : 1;
  film = replay;
  status.textContent = `Replay of "${replay.bug.label}", ${(replay.ticks / program.rate).toFixed(2)} s long${slow < 1 ? ', slowed down' : ''}. Tap the game to take over.`;
  playground.watch((dt) => {
    if (at >= frames.length) {
      rest += dt;
      if (rest > 1.4) show(replay);
      return;
    }
    owed = Math.min(owed + dt * slow, 0.1);
    while (owed >= 1 / program.rate && at < frames.length) {
      sim.stepFrame(frames[at++]);
      playground.refresh();
      owed -= 1 / program.rate;
    }
  });
}
stage.addEventListener('pointerdown', endFilm, true);
stage.addEventListener('keydown', endFilm, true);

function sendBots() {
  if (!program) return;
  const id = ++job;
  hunt.disabled = true;
  hunt.textContent = 'Bots are playing…';
  worker?.terminate();
  worker = new Worker(new URL('./bots.js', import.meta.url), { type: 'module' });
  const done = (children) => {
    hunt.disabled = !program;
    hunt.textContent = 'Send in the bots';
    if (id === job) report.replaceChildren(...children);
  };
  worker.onerror = () => done([element('p', { className: 'bad' }, 'The bots could not start in this browser. Try the command line instead.')]);
  worker.onmessage = ({ data }) => {
    if (data.failed) return void done([element('p', { className: 'bad' }, data.failed)]);
    done(describe(data));
    if (id === job && data.found.bugs.length) {
      cover.hidden = true;
      show(data.found.bugs[0].replay);
    }
  };
  worker.postMessage({ id, source: code.value });
}

function describe({ playtests, found, rate, took }) {
  const minutes = found.ticks / rate / 60;
  const played = minutes >= 90 ? `${(minutes / 60).toFixed(1)} hours` : `${minutes < 10 ? minutes.toFixed(1) : Math.round(minutes)} minutes`;
  const lines = [element('p', { className: 'summary' }, `${found.bots} bots played ${played} of this game in ${Math.max(0.01, took / 1000).toFixed(2)} seconds.`)];
  for (const bug of found.bugs) {
    const watch = element('button', { type: 'button', className: 'watch' }, 'Watch it again');
    watch.addEventListener('click', () => show(bug.replay));
    const steps = bug.replay.tape.slice(0, 6).map(([inputs, n]) => `${inputs ? `hold ${inputs.replaceAll('+', ' + ')}` : 'wait'} for ${n} tick${n === 1 ? '' : 's'}`).join(', then ');
    lines.push(element('div', { className: 'bug' },
      element('strong', {}, `Bug: ${explain(bug)}.`),
      element('span', {}, `${bug.bots} bot${bug.bots === 1 ? '' : 's'} hit it. The shortest way there: ${steps}${bug.replay.tape.length > 6 ? ', and a few more steps' : ''}.`),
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
    code.value = await sourceOf(name);
    load();
  } catch {
    status.textContent = 'That example did not load. Check your connection and try again.';
  }
}

let typing;
code.addEventListener('input', () => {
  clearTimeout(typing);
  typing = setTimeout(load, 500);
});
picker.addEventListener('change', () => open(picker.value));
hunt.addEventListener('click', sendBots);
$('restart').addEventListener('click', () => (film ? endFilm() : playground?.restart()));

// On a phone, a finger on a running game can't scroll the page. So the game waits under a
// cover until it is tapped, and goes back under it when it is scrolled away.
cover.hidden = !touch;
cover.addEventListener('click', () => {
  cover.hidden = true;
  if (playground) playground.paused = false;
});
new IntersectionObserver(([e]) => {
  if (e.isIntersecting === near) return;
  near = e.isIntersecting;
  if (near && front) {
    // Only one game at a time, so phones stay cool.
    front.stop();
    front = null;
    $('front').classList.remove('live');
    $('begin').hidden = $('begin').disabled = false;
    $('begin').textContent = 'Play it here';
  }
  if (near && !playground) launch();
  else if (playground && !film) {
    if (!near && touch) cover.hidden = false;
    playground.paused = !near || !cover.hidden;
  }
}, { rootMargin: '-15% 0px' }).observe(stage);
open(picker.value);
