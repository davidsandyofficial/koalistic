// Follows a thing through a video on this device, and works out how bouncy a dropped ball is.
import { MATERIALS } from '../src/materials.js';
import { createTracker, toTable } from '../src/track.js';

const $ = (id) => document.getElementById(id);
const view = $('view');
const ctx = view.getContext('2d', { willReadFrequently: true });
const video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto' });
const say = (text) => { $('say').textContent = text; };

let mode = 'aim';
let rate = 30;
let spot = null;
let ruler = null;
let ground = null;
let path = [];
let busy = false;
let worker = null;

const once = (name, most = 8000) => new Promise((done, fail) => {
  const timer = setTimeout(() => fail(new Error('This video stopped answering. Try a shorter one, or another format such as MP4.')), most);
  video.addEventListener(name, () => (clearTimeout(timer), done()), { once: true });
});
const watchFrames = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;

/** Counts how many pictures a second the video has, by playing a moment of it. */
async function countFrames() {
  if (!watchFrames) return 30;
  const times = [];
  const enough = new Promise((done) => {
    const next = (_, { mediaTime }) => {
      times.push(mediaTime);
      if (times.length > 12) done();
      else video.requestVideoFrameCallback(next);
    };
    video.requestVideoFrameCallback(next);
    setTimeout(done, 1500);
  });
  await video.play().catch(() => {});
  await enough;
  video.pause();
  const gaps = times.slice(1).map((t, i) => t - times[i]).filter((g) => g > 0.001).sort((a, b) => a - b);
  // Slow computers skip pictures while playing, so trust the shorter gaps.
  return gaps.length > 3 ? Math.min(240, Math.max(10, 1 / gaps[Math.floor(gaps.length / 4)])) : 30;
}

/** Moves to a moment and gives the exact time of the picture that shows there. */
async function seek(t) {
  let exact = null;
  const shown = watchFrames ? new Promise((done) => {
    video.requestVideoFrameCallback((_, { mediaTime }) => (exact = mediaTime, done()));
    setTimeout(done, 200);
  }) : null;
  const ready = once('seeked');
  video.currentTime = Math.min(Math.max(0, t), Math.max(0, video.duration - 0.001));
  await ready;
  await shown;
  return exact ?? t;
}

function paint() {
  if (!video.videoWidth) return;
  ctx.drawImage(video, 0, 0, view.width, view.height);
  const thick = Math.max(2, view.width / 260);
  const stroke = (color, draw) => {
    for (const [c, w] of [['rgb(0 0 0 / .55)', thick * 2], [color, thick]]) {
      Object.assign(ctx, { strokeStyle: c, lineWidth: w, lineCap: 'round' });
      ctx.beginPath();
      draw();
      ctx.stroke();
    }
  };
  if (ground !== null) stroke('#7fd1a8', () => (ctx.moveTo(0, ground), ctx.lineTo(view.width, ground)));
  if (ruler) stroke('#ffffff', () => (ctx.moveTo(...ruler[0]), ctx.lineTo(...ruler[1])));
  if (path.length) stroke('#ffc53d', () => path.forEach((p, i) => p.sure >= 0.25 && ctx[i ? 'lineTo' : 'moveTo'](p.x, p.y)));
  const at = path.at(-1) ?? spot;
  if (at) stroke('#ffc53d', () => ctx.arc(at.x, at.y, Number($('size').value), 0, 7));
}

const ready = () => {
  $('go').disabled = busy || !(spot && ruler && ground !== null && Number($('metres').value) > 0);
};
const TELL = { aim: 'Tap the middle of the thing, then set its size.', ruler: 'Drag from one end of the known length to the other.', floor: 'Tap where the ground is, under the thing.' };
function choose(next) {
  mode = next;
  for (const id of ['aim', 'ruler', 'floor']) $(id).setAttribute('aria-pressed', id === next);
  say(TELL[next]);
}
for (const id of ['aim', 'ruler', 'floor']) $(id).addEventListener('click', () => choose(id));

const spotOf = (e) => {
  const box = view.getBoundingClientRect();
  return [((e.clientX - box.left) / box.width) * view.width, ((e.clientY - box.top) / box.height) * view.height];
};
view.addEventListener('pointerdown', (e) => {
  if (busy) return;
  view.setPointerCapture(e.pointerId);
  const [x, y] = spotOf(e);
  if (path.length) forget();
  if (mode === 'aim') spot = { x, y };
  else if (mode === 'ruler') ruler = [[x, y], [x, y]];
  else ground = y;
  paint();
  ready();
});
view.addEventListener('pointermove', (e) => {
  if (busy || !view.hasPointerCapture(e.pointerId)) return;
  const [x, y] = spotOf(e);
  if (mode === 'aim') spot = { x, y };
  else if (mode === 'ruler' && ruler) ruler[1] = [x, y];
  else if (mode === 'floor') ground = y;
  paint();
});
view.addEventListener('pointerup', () => {
  if (busy) return;
  if (mode === 'ruler' && ruler && Math.hypot(ruler[1][0] - ruler[0][0], ruler[1][1] - ruler[0][1]) < 8) ruler = null;
  ready();
  if (mode === 'aim' && !ruler) choose('ruler');
  else if (mode === 'ruler' && ruler && ground === null) choose('floor');
  else if (!$('go').disabled) say('Ready. Track it when you like.');
  paint();
});
function forget() {
  path = [];
  $('result').hidden = true;
  $('answer').replaceChildren();
}

$('size').addEventListener('input', paint);
$('metres').addEventListener('input', ready);
let seeking = false;
$('start').addEventListener('input', async () => {
  $('when').textContent = `${Number($('start').value).toFixed(2)} s`;
  forget();
  if (seeking || busy) return;
  seeking = true;
  for (let want = -1; want !== Number($('start').value);) {
    want = Number($('start').value);
    await seek(want).catch(() => {});
    paint();
  }
  seeking = false;
});

$('file').addEventListener('change', async () => {
  const [file] = $('file').files;
  if (!file) return;
  say('Opening the video…');
  try {
    URL.revokeObjectURL(video.src);
    const loaded = Promise.race([once('loadeddata', 15000), new Promise((_, no) => { video.onerror = () => no(new Error('This browser can\'t open that video. MP4 files usually work.')); })]);
    video.src = URL.createObjectURL(file);
    video.load();
    await loaded;
    const k = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
    [view.width, view.height] = [Math.round(video.videoWidth * k), Math.round(video.videoHeight * k)];
    [spot, ruler, ground] = [null, null, null];
    forget();
    rate = await countFrames();
    $('start').max = Math.max(0, video.duration - 0.1);
    $('start').value = 0;
    $('when').textContent = '0.00 s';
    $('size').value = Math.round(view.width / 28);
    await seek(0);
    $('work').hidden = false;
    $('pick').firstChild.textContent = 'Choose another video';
    choose('aim');
    paint();
  } catch (e) {
    say(e.message);
  }
});

$('go').addEventListener('click', async () => {
  busy = true;
  ready();
  forget();
  const from = Number($('start').value);
  const until = Math.min(video.duration, from + 12);
  try {
    const grab = () => {
      ctx.drawImage(video, 0, 0, view.width, view.height);
      return ctx.getImageData(0, 0, view.width, view.height);
    };
    let time = await seek(from);
    const tracker = createTracker(grab(), spot.x, spot.y, Number($('size').value));
    path = [{ ...spot, time, sure: 1 }];
    let missing = 0;
    for (let i = 1; missing < rate / 2; i++) {
      const want = time + 1.5 / rate; // the middle of the next picture
      if (want >= until) break;
      const next = await seek(want);
      time = next > time ? next : time + 1 / rate;
      const p = tracker.next(grab());
      path.push({ ...p, time });
      missing = p.sure < 0.25 ? missing + 1 : 0;
      paint();
      say(`Following it: ${(time - from).toFixed(1)} s`);
    }
    if (missing) path.splice(-missing);
    const good = path.filter((p) => p.sure >= 0.25).length;
    if (good < 5) throw new Error('It got lost straight away. Try a bigger circle, or a moment where the thing stands out more.');
    say(`Followed it for ${(path.at(-1).time - path[0].time).toFixed(2)} s, in ${good} pictures.`);
    $('result').hidden = false;
  } catch (e) {
    say(e.message);
  }
  busy = false;
  paint();
  ready();
});

const table = () => {
  const slow = Number($('slow').value);
  const perMetre = Math.hypot(ruler[1][0] - ruler[0][0], ruler[1][1] - ruler[0][1]) / Number($('metres').value);
  return { perMetre, text: toTable(path.map((p) => ({ ...p, time: p.time / slow })), { perMetre, ground }) };
};
$('save').addEventListener('click', () => {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([`${table().text}\n`], { type: 'text/csv' })), download: 'real-ball.csv' });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
});

$('bounce').addEventListener('click', () => {
  const { text, perMetre } = table();
  const show = (...lines) => $('answer').replaceChildren(...lines.map((l) => (typeof l === 'string' ? Object.assign(document.createElement('p'), { textContent: l }) : l)));
  show('Trying out balls until one moves like yours…');
  $('bounce').disabled = true;
  worker?.terminate();
  worker = new Worker(new URL('./measure-worker.js', import.meta.url), { type: 'module' });
  worker.onerror = () => ($('bounce').disabled = false, show('That didn\'t work in this browser. Save the file and use koalistic fit instead.'));
  worker.onmessage = ({ data }) => {
    $('bounce').disabled = false;
    if (data.failed) return void show(data.failed);
    const { BOUNCE, PULL } = data.values;
    const off = Math.abs(PULL / 9.81 - 1);
    const near = [...MATERIALS.values()].sort((a, b) => Math.abs(a.bounce - BOUNCE) - Math.abs(b.bounce - BOUNCE))[0];
    const code = document.createElement('pre');
    code.textContent = `material MyBall { like = rubber; bounce = ${BOUNCE.toFixed(2)} }`;
    show(
      `Your ball keeps ${Math.round(BOUNCE * 100)}% of its speed at each bounce. The closest built-in material is ${near.name}, at ${Math.round(near.bounce * 100)}%.`,
      off < 0.08 ? `Gravity came out as ${PULL.toFixed(1)} m/s², and it should be 9.8, so your known length looks right.` : `Gravity came out as ${PULL.toFixed(1)} m/s² instead of 9.8. Check the known length and the slow motion setting, because one of them is probably off.`,
      code,
      ...(data.after > 0.25 ? ['The match is rough, though. A steadier camera, or a start closer to the drop, would help.'] : []),
    );
  };
  worker.postMessage({ text, radius: Number($('size').value) / perMetre });
});
