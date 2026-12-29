// Every built-in of the language, written once. The checker, the guide and the tools for AI
// agents all read this table, so they can't drift apart.
//
//   use   where it can be called: any, ask (state, tick, rules, view, hud), act (tick only),
//         shape, joint, view, hud, sound
//   args  "name: type", with ? after the name when it can be left out, or "...": anything to show

import { NONE, parseUnit } from './units.js';

const fn = (use, name, args, gives, help) => ({ use, name, args, gives, help });

export const NEW_FUNCTIONS = [
  // --- maths
  fn('any', 'exp', ['x: num'], 'num', 'e to the power x'),
  fn('any', 'log', ['x: num'], 'num', 'the natural logarithm'),
  fn('any', 'pow', ['x: num', 'power: num'], 'num', 'x to any power; x^2 is quicker for whole powers'),
  fn('any', 'asin', ['x: num'], 'num', 'the angle whose sine is x'),
  fn('any', 'acos', ['x: num'], 'num', 'the angle whose cosine is x'),
  fn('any', 'ridges', ['x: num', 'y: num', 'z?: num'], 'num', 'like noise, but with sharp crests: 1 along a ridge, falling to 0 between. Good for mountains'),
  fn('any', 'ease', ['x: num'], 'num', 'turns 0 to 1 into a smooth start and stop'),
  fn('any', 'noise', ['x: num', 'y?: num', 'z?: num'], 'num', 'smooth random hills from about -1 to 1, the same every time'),
  fn('any', 'survey', ['file: text', 'x: m', 'z: m'], 'm', 'height of real land from a .land file, with its middle at 0, 0. Make the file with koalistic survey'),
  fn('any', 'rgb', ['r: num', 'g: num', 'b: num'], 'color', 'a colour from three numbers from 0 to 1'),
  // --- rotations. Forward is -z, right is +x, up is +y.
  fn('any', 'turn', ['axis: vec3 num', 'angle: angle'], 'rot', 'a rotation about any axis'),
  fn('any', 'yaw', ['angle: angle'], 'rot', 'turns left (about up)'),
  fn('any', 'pitch', ['angle: angle'], 'rot', 'tips the nose up (about right)'),
  fn('any', 'roll', ['angle: angle'], 'rot', 'leans left (about back)'),
  fn('any', 'look_along', ['direction: vec3 any'], 'rot', 'the upright rotation that faces a direction'),
  fn('any', 'forward', ['facing: rot'], 'vec3 num', 'which way it faces'),
  fn('any', 'rightward', ['facing: rot'], 'vec3 num', 'its right-hand side'),
  fn('any', 'upward', ['facing: rot'], 'vec3 num', 'its top'),
  fn('any', 'inverse', ['facing: rot'], 'rot', 'the rotation that undoes this one'),
  // --- asking about the world
  fn('ask', 'touching', ['a: body', 'b: body|group'], 'bool', 'are they in contact? b can be one body or a whole group'),
  fn('ask', 'grounded', ['b: body'], 'bool', 'is something underneath holding it up?'),
  fn('ask', 'impact', ['b: body'], 'm/s', 'speed of the hardest knock it took this tick'),
  fn('ask', 'broken', ['b: body'], 'num', 'how much of it has come away: 0 when whole, 1 when nothing is left standing'),
  fn('ask', 'speed', ['b: body'], 'm/s', 'how fast it moves'),
  fn('ask', 'ray', ['from: vec3 m', 'direction: vec3 any', 'most: m', 'skip?: body'], 'm', 'distance to the first solid thing, or `most` when nothing is there'),
  fn('ask', 'sees', ['from: vec3 m', 'b: body', 'skip?: body'], 'bool', 'can this point see the body with nothing in the way?'),
  fn('ask', 'way', ['from: vec3 m', 'to: vec3 m', 'clearance?: m'], 'vec3 num', 'the direction to walk to get there around fixed bodies; zero when there is no way'),
  fn('ask', 'water_height', ['at: vec3 m'], 'm', 'height of the water surface there, waves included'),
  fn('ask', 'land_height', ['x: m', 'z: m'], 'm', 'height of the land there, erosion and road included'),
  fn('ask', 'every', ['gap: s'], 'bool', 'true on one tick in each gap: if every(2 s) { ... }'),
  // --- acting on the world
  fn('act', 'push', ['b: body', 'force: vec3 N', 'at?: vec3 m'], 'nothing', 'pushes for this tick; call it every tick to keep pushing. At a point, it also turns the body'),
  fn('act', 'kick', ['b: body', 'impulse: vec3 kg*m/s', 'at?: vec3 m'], 'nothing', 'one sudden hit'),
  fn('act', 'twist', ['b: body', 'torque: vec3 N*m'], 'nothing', 'turns it for this tick'),
  fn('act', 'walk', ['b: body', 'velocity: vec3 m/s', 'grip?: m/s^2'], 'nothing', 'moves a character sideways towards a speed, leaving falling alone'),
  fn('act', 'motor', ['j: joint', 'speed: 1/s', 'torque: N*m'], 'nothing', 'drives a hinge at a speed, using at most this torque'),
  fn('act', 'slide', ['j: joint', 'speed: m/s', 'force: N'], 'nothing', 'drives a slider at a speed, using at most this force'),
  fn('act', 'steer', ['wheel: joint', 'angle: angle'], 'nothing', 'turns a wheel; positive is right'),
  fn('act', 'drive', ['wheel: joint', 'torque: N*m'], 'nothing', 'engine torque on a wheel; negative is reverse'),
  fn('act', 'brake', ['wheel: joint', 'torque: N*m'], 'nothing', 'brake torque on a wheel'),
  fn('act', 'cut', ['j: joint'], 'nothing', 'breaks a joint for good'),
  fn('act', 'play', ['sound: sound', 'volume?: num', 'pitch?: num'], 'nothing', 'plays a sound, or starts music'),
  fn('act', 'play_at', ['sound: sound', 'at: vec3 m', 'volume?: num', 'pitch?: num'], 'nothing', 'plays a sound from a place in the world'),
  fn('act', 'stop', ['sound: sound'], 'nothing', 'stops music'),
  fn('act', 'smash', ['b: body', 'at: vec3 m', 'energy: J'], 'nothing', 'hits a thing that has pieces with this much energy; what that is not enough to break is remembered'),
  fn('act', 'blast', ['at: vec3 m', 'energy: J'], 'nothing', 'an explosion: throws things about and breaks what is near. A hand grenade is about 600 kJ'),
  fn('act', 'lightning', ['at: vec3 m'], 'nothing', 'a flash of lightning that comes down here. The thunder follows as late as the distance says'),
  fn('act', 'clear', ['b: body'], 'nothing', 'takes away the pieces of a broken thing. To mend it, set active to true'),
  // --- shapes
  fn('shape', 'sphere', ['radius: m'], 'shape', 'a ball'),
  fn('shape', 'box', ['width: m', 'height: m', 'depth: m'], 'shape', 'a box, centred'),
  fn('shape', 'capsule', ['radius: m', 'height: m'], 'shape', 'a cylinder with round ends, good for characters'),
  fn('shape', 'cylinder', ['radius: m', 'height: m'], 'shape', 'an upright cylinder'),
  fn('shape', 'cone', ['radius: m', 'height: m'], 'shape', 'an upright cone'),
  fn('shape', 'ground', [], 'shape', 'endless flat ground'),
  fn('shape', 'terrain', ['height: fn', 'across: m', 'cell: m'], 'shape', 'land from a function fn hills(x: m, z: m) -> m'),
  fn('shape', 'landscape', ['height: fn', 'erosion?: m', 'route?: route', 'width?: m'], 'shape', 'endless land with real-looking mountains. The function gives the big shapes; erosion is how deep the gullies cut. A route, fn road(z: m) -> vec2 m, gives how far across and how high a road runs at each z'),
  fn('shape', 'compound', ['shape: shape', 'offset: vec3 m', '...pairs'], 'shape', 'several shapes stuck together, each with an offset'),
  fn('shape', 'model', ['file: text', 'tall: m'], 'shape', 'a .glb 3D model, scaled to this height'),
  // --- joints
  fn('joint', 'ball', ['a: body', 'b: body|world', 'at: vec3 m'], 'joint', 'a ball and socket at a point'),
  fn('joint', 'hinge', ['a: body', 'b: body|world', 'at: vec3 m', 'axis: vec3 num', 'from?: angle', 'to?: angle'], 'joint', 'turns about one axis, between two angles if you give them'),
  fn('joint', 'weld', ['a: body', 'b: body|world', 'at: vec3 m'], 'joint', 'glued'),
  fn('joint', 'slider', ['a: body', 'b: body|world', 'axis: vec3 num'], 'joint', 'moves along one line, such as a lift'),
  fn('joint', 'rope', ['a: body', 'b: body|point', 'length: m'], 'joint', 'can go slack but never longer'),
  fn('joint', 'spring', ['a: body', 'b: body|point', 'length: m', 'stiffness: N/m', 'damping: N*s/m'], 'joint', 'pulls and pushes back to its length'),
  fn('joint', 'wheel', ['car: body', 'at: vec3 m', 'radius: m', 'travel: m', 'stiffness: N/m', 'damping: N*s/m'], 'joint', 'a sprung wheel with a real tyre; `at` is measured from the car'),
  // --- the picture
  fn('view', 'camera', ['eye: vec3 m', 'target: vec3 m'], 'nothing', 'where the camera is and what it looks at'),
  fn('view', 'chase', ['b: body', 'behind: m', 'above: m'], 'nothing', 'a camera that follows smoothly behind a body'),
  fn('view', 'orbit', ['centre: vec3 m', 'distance: m'], 'nothing', 'a camera the player can drag around'),
  fn('view', 'lens', ['length: m', 'upright?: m'], 'nothing', 'focal length on a full-frame camera: 24 mm is wide, 85 mm is close. A second one is for pictures taller than they are wide, such as a phone held upright'),
  fn('view', 'bank', ['angle: angle'], 'nothing', 'leans the camera over, as when a plane turns; positive leans to the right'),
  fn('view', 'aperture', ['f: num'], 'nothing', 'f-number: 1.8 blurs the background, 16 keeps everything sharp'),
  fn('view', 'focus', ['distance: m'], 'nothing', 'what distance is sharp; without it, the target is'),
  fn('view', 'exposure', ['stops: num'], 'nothing', 'brighter (+1 doubles) or darker'),
  fn('view', 'sun', ['height: angle', 'bearing: angle'], 'nothing', 'height above the horizon, and direction from north (-z) clockwise. Below 0 deg is night'),
  fn('view', 'haze', ['amount: num'], 'nothing', 'dust in the air: 1 is clear, 5 is hazy'),
  fn('view', 'clouds', ['cover: num'], 'nothing', 'from 0 (clear) to 1 (overcast)'),
  fn('view', 'fog', ['sight: m'], 'nothing', 'how far you can see'),
  fn('view', 'lamp', ['at: vec3 m', 'power: lm', 'warmth?: K'], 'nothing', 'a bulb: 800 lm at 2700 K is a warm room light'),
  fn('view', 'spot', ['at: vec3 m', 'direction: vec3 any', 'spread: angle', 'power: lm', 'warmth?: K'], 'nothing', 'a spotlight'),
  fn('view', 'place', ['shape: shape', 'material: material', 'at: vec3 m', 'facing?: rot', 'color?: color'], 'nothing', 'draws something that has no physics'),
  fn('view', 'animate', ['b: body', 'clip: words', 'at: s'], 'nothing', 'plays a movement stored in a model, such as "Run"; pass time to loop it. Movements without a name are "clip 1", "clip 2" and so on'),
  fn('view', 'scatter', ['kind: text', 'spacing: m', 'where?: spread', 'color?: color'], 'nothing', 'spreads "pine", "tree", "bush", "tussock" or "stone" over a landscape, only for looks. A function, fn forest(x: m, z: m) -> num, says how much of each place they fill, 0 to 1'),
  fn('view', 'tag', ['at: vec3 m', '...'], 'nothing', 'text that floats in the world, such as a name'),
  fn('view', 'smoke', ['at: vec3 m', 'amount: num'], 'nothing', 'smoke from a point while it is called'),
  fn('view', 'fire', ['at: vec3 m', 'size: m'], 'nothing', 'a flame with light and smoke'),
  fn('view', 'sparks', ['at: vec3 m', 'amount: num'], 'nothing', 'glowing sparks'),
  fn('view', 'spray', ['at: vec3 m', 'amount: num'], 'nothing', 'water thrown up, such as behind a wheel on a wet road'),
  fn('view', 'hear', ['sound: sound', 'at: vec3 m', 'pitch?: num', 'volume?: num'], 'nothing', 'a looping sound that lasts while it is called, such as an engine'),
  // --- words on the screen
  fn('hud', 'stat', ['name: words', '...'], 'nothing', 'a small readout in the corner'),
  fn('hud', 'message', ['...'], 'nothing', 'big words in the middle'),
  fn('hud', 'hint', ['...'], 'nothing', 'a line of help at the bottom'),
  fn('hud', 'bar', ['name: words', 'amount: num', 'color?: color'], 'nothing', 'a meter from 0 to 1'),
  fn('hud', 'crosshair', [], 'nothing', 'a small aiming mark'),
  // --- making sounds
  fn('sound', 'tone', ['wave: text', 'from: Hz', 'to: Hz', 'length: s', 'volume?: num'], 'nothing', 'a sweep: "sine", "triangle", "square" or "saw"'),
  fn('sound', 'strike', ['material: material', 'size: m', 'volume?: num'], 'nothing', 'the knock of a real material this big'),
  fn('sound', 'hiss', ['pitch: Hz', 'length: s', 'volume?: num'], 'nothing', 'a burst of noise around a pitch: wind, a splash, a snare'),
  fn('sound', 'engine', ['cylinders: num'], 'nothing', 'an engine at 1000 rpm; raise its pitch with hear()'),
  fn('sound', 'pause', ['length: s'], 'nothing', 'what follows starts this much later'),
  fn('sound', 'file', ['name: text'], 'nothing', 'a recorded sound such as "splash.mp3"'),
];

export const OLD_FUNCTIONS = [
  ['abs', 'x', 'size without the sign'], ['min', 'a, b', 'the smaller'], ['max', 'a, b', 'the larger'],
  ['clamp', 'x, low, high', 'keeps x between two limits'], ['sign', 'x', '-1, 0 or 1'], ['floor', 'x', 'rounds down'],
  ['ceil', 'x', 'rounds up'], ['round', 'x', 'rounds to the nearest whole number'], ['sqrt', 'x', 'square root, units included'],
  ['sin', 'angle', 'sine'], ['cos', 'angle', 'cosine'], ['tan', 'angle', 'tangent'], ['atan2', 'y, x', 'the angle of a direction'],
  ['lerp', 'a, b, t', 'blends numbers, vectors, colours or rotations'], ['mod', 'a, b', 'remainder that is never negative'],
  ['random', 'low, high', 'a random number; only in tick and starting values'], ['approach', 'x, target, most', 'moves x towards target by at most this much'],
  ['vec2', 'x, y', 'makes a vector'], ['vec3', 'x, y, z', 'makes a vector: x right, y up, z towards you'], ['length', 'v', 'how long a vector is'],
  ['normalize', 'v', 'the same direction, one long'], ['dot', 'a, b', 'how much two directions agree'], ['cross', 'a, b', 'a direction square to both'],
  ['distance', 'a, b', 'how far apart two points are'],
];

/** Fields every body has. `fixed after start` ones can't be changed by tick. */
export const BODY_FIELDS = {
  shape: { type: 'shape', once: true, help: 'needed: sphere(), box(), capsule() and so on' },
  material: { type: 'material', once: true, help: 'a real material such as oak or steel; decides weight, grip, bounce, sound and looks. Default plastic' },
  position: { type: 'vec3 m', help: 'where its centre of mass is' },
  velocity: { type: 'vec3 m/s', help: 'how it moves' },
  facing: { type: 'rot', help: 'which way it is turned' },
  spin: { type: 'vec3 1/s', help: 'how it turns, about each axis' },
  mass: { type: 'kg', once: true, help: 'worked out from the material and shape unless you set it' },
  pieces: { type: 'num', once: true, help: 'how many pieces it can break into, up to 200; without it, it never breaks. The material decides how hard that is' },
  fixed: { type: 'bool', help: 'true for things that never get pushed, such as floors' },
  upright: { type: 'bool', help: 'true for characters that should not fall over' },
  ghost: { type: 'bool', help: 'true to notice touches without blocking anything' },
  active: { type: 'bool', help: 'false takes it out of the world; true puts it back' },
  visible: { type: 'bool', help: 'false hides it but keeps it solid' },
  steep: { type: 'material', once: true, help: 'for land: what shows where it is steep, such as rock' },
  high: { type: 'material', once: true, help: 'for land: what lies above the snow line, such as snow' },
  snowline: { type: 'm', once: true, help: 'for land: the height where `high` begins' },
  color: { type: 'color', help: 'paints it, instead of the material\'s own colour' },
};

/** Things you can read from a joint. */
export const JOINT_FIELDS = {
  angle: { type: 'num', help: 'how far a hinge or wheel has turned' },
  spin: { type: '1/s', help: 'how fast a wheel turns' },
  load: { type: 'N', help: 'weight on a wheel' },
  slip: { type: 'num', help: 'how much a tyre slides; over about 0.15 it squeals' },
  squash: { type: 'm', help: 'how far a wheel\'s spring is pressed in' },
  broken: { type: 'bool', help: 'true after cut()' },
  position: { type: 'vec3 m', help: 'where it is; for a wheel, the middle of the hub' },
  facing: { type: 'rot', help: 'which way it is turned; a wheel includes its steering and rolling' },
};

export const WORLD_FIELDS = {
  gravity: { type: 'm/s^2', or: 'vec3 m/s^2', help: '9.81 m/s^2 unless you change it; a vec3 can point anywhere' },
  air: { type: 'kg/m^3', help: 'air density, 1.2 kg/m^3 unless you change it; 0 for no drag' },
  wind: { type: 'vec3 m/s', help: 'moving air' },
  water: { type: 'm', help: 'height of the water; leave out for no water' },
  waves: { type: 'm', help: 'height of the waves, trough to crest' },
  rain: { type: 'num', help: 'from 0 (dry) to 1 (a downpour). Wets the land and everything under the open sky, makes land and roads slippery, and is seen and heard' },
  snow: { type: 'num', help: 'the same for snow, which also settles' },
  quiet: { type: 'bool', help: 'true turns off the automatic sounds of things that touch' },
};

const special = new Set(['nothing', 'bool', 'color', 'rot', 'shape', 'material', 'sound', 'joint', 'text', 'words', 'fn', 'route', 'spread', 'angle', 'body', 'body|group', 'body|world', 'body|point']);

/** Turns a type written as text into the checker's form. */
export function readType(text) {
  if (special.has(text)) return { k: text };
  if (text === 'num') return { k: 'num', dim: NONE };
  const vec = /^(vec[23]) (.+)$/.exec(text);
  if (vec) return vec[2] === 'any' ? { k: vec[1], dim: null } : { k: vec[1], dim: vec[2] === 'num' ? NONE : unit(vec[2]) };
  return { k: 'num', dim: unit(text) };
}
const unit = (text) => (text.startsWith('1/') ? parseUnit(text.slice(2)).dim.map((v) => (v === 0 ? 0 : -v)) : parseUnit(text).dim);

export const CALLS = new Map();
for (const f of NEW_FUNCTIONS) {
  const args = f.args.filter((a) => !a.startsWith('...')).map((a) => {
    const [name, type] = a.split(': ');
    return { name: name.replace('?', ''), optional: name.endsWith('?'), type: readType(type) };
  });
  const made = { ...f, list: args, more: f.args.find((a) => a.startsWith('...')) ?? null, result: readType(f.gives) };
  CALLS.set(`${f.use}:${f.name}`, made);
}

/** Every use a function name has, such as box in shapes and in 2D drawing. */
export const usesOf = (name) => NEW_FUNCTIONS.filter((f) => f.name === name).map((f) => f.use);

/** How it is written. `words` is text you can choose with if; `text` has to be in quotes right there. */
export const signature = (f) => `${f.name}(${f.args.join(', ')})${f.gives === 'nothing' ? '' : ` -> ${f.gives}`}`;
