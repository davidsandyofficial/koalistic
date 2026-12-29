// The language guide, written for people in a hurry and for AI agents. The lists come from the
// same tables the checker uses, so the guide can't fall behind the language.

import { MATERIALS, MATERIAL_FIELDS } from './materials.js';
import { BODY_FIELDS, JOINT_FIELDS, NEW_FUNCTIONS, OLD_FUNCTIONS, WORLD_FIELDS, signature } from './reference.js';
import { unitNames } from './units.js';

export const EXAMPLE = `game "Crate Climb" ship
rate 60 Hz
input { jump, move: stick, look: turn }

const RUN = 5 m/s
const HOP = 6 m/s

enum Phase { Playing, Won }

fn hills(x: m, z: m) -> m { return 1.2 m * noise(x / 12 m, z / 12 m) }

world { wind = vec3(2 m/s, 0 m/s, 1 m/s) }

state {
  phase = Phase.Playing
  heading = 0
  best = 0 m
}
keep { best }

body Land { shape = terrain(hills, 80 m, 1 m); material = grass; fixed = true }

body Hero {
  shape = capsule(0.35 m, 1.7 m)
  material = leather
  color = "#94a19b"
  position = vec3(0 m, hills(0 m, 6 m) + 0.9 m, 6 m)
  upright = true
}

body Step[6] {
  shape = box(2 m, 0.5 m, 2 m)
  material = if mod(index, 2) == 0 then oak else granite
  position = vec3(0 m, 1 m + index * 0.9 m, 1 m - index * 2.4 m)
  fixed = true
}

body Crate[8] {
  shape = box(0.6 m, 0.6 m, 0.6 m)
  material = pine
  position = vec3((index - 3.5) * 0.9 m, 3 m, 3 m)
}

tick {
  heading -= look.x
  let want = yaw(heading) * vec3(move.x, 0, -move.y) * RUN
  walk(Hero, want)
  Hero.facing = yaw(heading)
  if jump.pressed and grounded(Hero) {
    kick(Hero, vec3(0, 1, 0) * HOP * Hero.mass)
    play(Boing)
  }
  best = max(best, Hero.position.y)
  if touching(Hero, Step[5]) and phase == Phase.Playing {
    phase = Phase.Won
    play(Fanfare)
  }
  if Hero.position.y < -20 m { Hero.position = vec3(0 m, 3 m, 6 m) }
}

view {
  chase(Hero, 6 m, 2.6 m)
  sun(35 deg, 220 deg)
  clouds(0.4)
  // Two ears and a nose. They have no physics, so they just come along.
  let head = Hero.position + vec3(0, 0.6 m, 0)
  for side in 0..2 {
    place(sphere(0.17 m), cloth, head + Hero.facing * vec3((side * 2 - 1) * 0.33 m, 0.18 m, 0), Hero.facing, "#7d8a84")
  }
  place(sphere(0.08 m), rubber, head + Hero.facing * vec3(0, -0.02 m, -0.34 m))
}

hud {
  stat("Highest", best)
  if phase == Phase.Won { message("You made it!") } else { hint("Climb to the top step") }
}

sound Boing { tone("triangle", 220 Hz, 520 Hz, 0.18 s, 0.4) }
sound Fanfare { strike(brass, 0.25 m); pause(0.15 s); strike(brass, 0.18 m) }

always "never lost for good" { Hero.position.y > -30 m }
goal "get onto the first step" { grounded(Hero) and Hero.position.y > 1.6 m }

playtest "you can walk and jump" {
  run 0.5 s
  hold move = vec2(0, 1) for 0.5 s
  expect Hero.position.z < 4.5 m
  hold jump for 0.1 s
  expect Hero.velocity.y > 3 m/s
}
`;

const RULES = `## Rules of the language

- One statement per line, or separate them with \`;\`. Comments start with \`//\`. Sections can come in any order.
- Units follow a number: \`3 m\`, \`9.81 m/s^2\`, \`45 deg\`, \`800 lm\`. No spaces inside a compound unit. Units: ${unitNames().join(' ')}.
- \`+ - < > ==\` and assignment need matching units. \`*\` and \`/\` combine units. A plain \`0\` fits any unit. Angles are plain numbers, but a literal angle needs \`deg\` or \`rad\`.
- In 3D: x is right, y is up, and forward is -z. Positions are in metres and are the centre of a thing.
- Types: a unit such as \`m/s\`, or \`num\`, \`bool\`, \`color\`, \`rot\`, \`vec2 m\`, \`vec3 m/s\`, the name of an enum, or the name of a body or entity.
- Statements: \`let x = v\` (fixed), \`var x = v\` (can change), \`x = v\`, \`+= -= *= /=\`, \`if c { } else if d { } else { }\`, \`for c in Crate { }\`, \`for i in 0..10 { }\`, \`return v\`. There is no \`while\` and no recursion.
- Expressions: \`and or not\`, \`if c then a else b\`, \`x^2\` (whole powers), \`all c in E: cond\`, \`any c in E: cond\`, \`count c in E: cond\`, \`sum c in E: value\`, \`E[i].field\`, \`c.index\`, \`v.x\`. A colour is text like \`"#3b7a57"\`.
- \`rot * vec3\` turns a vector; \`rot * rot\` adds rotations. Write \`vec3(0, 1, 0) * 5 m/s\` or \`vec3(0 m/s, 5 m/s, 0 m/s)\`.
- Only \`tick\`, and functions without \`->\`, can change anything. \`fn name(a: type) -> type { }\` works something out; \`fn name(a: type) { }\` is an action called from tick.
- Names can't be units (m, s, g, h, N, J, W ...), language words or names already used. Words like \`speed\`, \`mass\` and \`material\` are free to use.
- Inputs: \`input { jump, move: stick, look: turn }\`. A button is true while held, and \`jump.pressed\` and \`jump.released\` are true for one tick. A stick is a vec2 from -1 to 1, with y up. A turn is a vec2 of radians since the last tick. Phones get on-screen controls for all of them automatically.
- \`players 4\` makes a game for 4. Then inputs belong to \`Player[i]\`: \`for p in Player { if p.jump.pressed { ... } }\`. \`p.here\` is false for someone who left. You can declare \`body Player[4] { ... }\` yourself. In view and hud, \`me\` is the number of the player at this screen. Online play needs no other code.
- \`sketch\` turns unit mistakes into warnings. \`ship\` makes them errors and needs at least one \`always\` or \`playtest\`.
- The same game, seed and inputs always give the same bits, on every computer. \`random(lo, hi)\` works in tick and starting values.

## Sections

- \`game "Name" sketch|ship\`, \`rate 60 Hz\` (1 to 1000; use 60 for 3D), \`players 2\`, \`input { }\`
- \`const NAME = value\`, \`enum Phase { Menu, Playing }\` (use as \`Phase.Menu\`)
- \`state { score = 0 }\`, \`keep { best }\` (state values remembered between games)
- \`table Step = "steps.csv" { x: m; kind: Kind }\`: rows from a file, read as \`Step[i].x\` and \`Step.size\`
- \`entity Coin[20] { x = 0 m; taken = false }\`: a group of things without physics. \`index\` is each one's number.
- \`body Crate[20] { shape = ...; material = ...; position = ...; hits = 0 }\`: a group with real physics, drawn for you. Leave out \`[20]\` for a single one, then use it by name: \`Car.velocity\`.
- \`joint Name = hinge(...)\` or \`joint Name[9] = rope(Bead[index], Bead[index + 1], 0.3 m)\`
- \`world { }\`, \`material Name { like = rubber; bounce = 0.95 }\`
- \`cloth Flag { width = 2 m; height = 1.2 m; position = vec3(...); pin = "left" }\` (pin: "top", "left", "corners" or "none"; also grid, facing, material, color, weight)
- \`tick { }\`, \`view { }\` (3D camera and light), \`hud { }\` (words on screen), \`draw { }\` (2D pictures)
- \`sound Ping { tone("sine", 880 Hz, 440 Hz, 0.2 s) }\`, \`music Theme { tempo 96; bass "C2 . G2 ."; pad "Cm _ Ab _"; drums "k.x.o.x." }\`. Each word of music lasts half a beat: notes like C4 or F#3, chords like Am or C4+E4+G4, \`.\` rests and \`_\` holds. Instruments: bass pad pluck bells strings lead flute piano drums (k kick, o snare, x hat, t tom). Add \`once\` to play it one time.
- \`always "label" { condition }\` must stay true; bots try to break it. \`goal "label" { condition }\` should be reachable.
- \`playtest "label" { run 1 s; hold jump, move = vec2(0, 1) for 0.5 s; hold Player[1].fire for 1 s; set x = 3 m; expect cond; expect cond within 2 s }\`
- \`explore { bots 30; time 20 s }\`
- \`tune BOUNCE = 0.7 in 0.3..0.95\` and \`match "real.csv" { height = Ball.position.y }\`: \`koalistic fit\` finds the values that match something measured, such as a video of a real ball. The file needs a \`time\` column in seconds.`;

const list = (rows) => rows.map((r) => `- ${r}`).join('\n');
const functions = (use) => list(NEW_FUNCTIONS.filter((f) => f.use === use).map((f) => `\`${signature(f)}\`: ${f.help}`));
const fields = (table) => list(Object.entries(table).map(([n, f]) => `\`${n}\` (${f.type}): ${f.help}`));

const materials = () => {
  const rows = [...MATERIALS.values()].map((m) => `${m.name}: ${m.density} kg/m^3, friction ${m.friction}, bounce ${m.bounce}${m.metal ? ', metal' : ''}${m.clear ? ', see-through' : ''}`);
  return `One word decides how a thing weighs, slides, bounces, sounds and looks.\n\n${list(rows)}\n\nMake your own with \`material Name { like = oak; ... }\`. It can set: ${Object.entries(MATERIAL_FIELDS).map(([n, t]) => `${n} (${t})`).join(', ')}. \`glow\` is brightness in candela per square metre; 5000 is a bright screen or sign.`;
};

export const ERRORS = [
  ['K001', 'syntax, or a unit that doesn\'t exist'], ['K101', 'an unknown name'], ['K102', 'a name used twice'], ['K103', 'a reserved name'],
  ['K104', 'an index past the end'], ['K201', 'units that don\'t match'], ['K202', 'the wrong kind of value'], ['K203', 'an angle without a unit'],
  ['K301', 'changing something that can\'t change here'], ['K302', 'a function that ends up calling itself'], ['K303', 'something used in a block where it isn\'t allowed'],
  ['K305', 'an input that doesn\'t say whose it is'], ['K306', 'land shaped by something the graphics card can\'t work out'], ['K401', 'ship mode without a rule or playtest'],
];

export const LAND_EXAMPLE = `fn road(z: m) -> vec2 m { return vec2(90 m * noise(z / 600 m), 12 m * noise(z / 500 m, 4)) }
fn hills(x: m, z: m) -> m {
  let d = max(0 m, abs(x) - 200 m)
  return road(z).y + ease(clamp(d / 1800 m, 0, 1)) * (200 m + 1400 m * ridges(x / 2000 m, z / 2000 m))
}
fn forest(x: m, z: m) -> num { return clamp(noise(x / 250 m, z / 250 m) * 3, 0, 1) }
body Land {
  shape = landscape(hills, 200 m, road, 7 m)
  material = grass
  steep = rock
  high = snow
  snowline = 1000 m
  fixed = true
}
view { scatter("pine", 7 m, forest); scatter("tussock", 0.8 m) }`;
const LAND = `## Endless land

\`landscape\` makes land that never ends, for driving, flying and exploring. You write the big shapes as a function; the engine carves the gullies, lays the road, and works out only what is near.

\`\`\`
${LAND_EXAMPLE}
\`\`\`

- The height function gives valleys and mountains, not details. Erosion then cuts gullies up to that deep, on steep ground only, so flat ground stays as you made it. 100 m to 250 m suits real mountains.
- \`ridges(x, z)\` has sharp crests, for mountain chains. \`noise(x, z)\` rolls. Divide by the size you want: \`x / 2000 m\` gives mountains about two kilometres apart. Add a third number to get a different pattern.
- A route says how far across (x) and how high (y) the middle of the road is at each z. The land bends to meet it, and tyres grip its seal and gravel differently. Because it goes by z, a road can wind but never turn back or fork.
- These functions, and the ones given to \`scatter\`, run on the graphics card too. They can only use their own x and z, consts, maths and other such functions. Anything else is error K306.
- \`land_height(x, z)\` gives the finished height, in tick, view and rules. In starting values it works for bodies declared below the land: \`position = vec3(5 m, land_height(5 m, 0 m) + 1 m, 0 m)\`.
- \`scatter\` is for looks. Its trees and stones keep off the road, off cliffs and below the snow, and nothing bumps into them. For a rock you can hit, declare a body.
- A game draws one landscape. Use kilometres freely: it stays exact near the camera however far you go.

## Real land

\`koalistic survey valley.tif --credit "LINZ, CC BY 4.0"\` packs measured heights into a small \`.land\` file. It reads GeoTIFF, ESRI ASCII grids (.asc) and SRTM tiles (.hgt). Then use it as the shape, or mix it with your own:

\`\`\`
fn hills(x: m, z: m) -> m { return survey("valley.land", x, z) }
\`\`\`

The middle of the survey is at 0, 0, east is x and south is z. Past its edge the land runs back the way it came. Set the erosion to 0 m, since real land has its gullies already. Many countries give their height data away; keep the credit they ask for.`;

/** Used by a test as well, so it is kept apart. */
export const BREAK_EXAMPLE = `body Wall {
  shape = box(4 m, 2 m, 0.2 m)
  material = brick
  pieces = 60
  position = vec3(0 m, 1 m, -6 m)
}
body Ball {
  shape = sphere(0.2 m)
  material = steel
  position = vec3(0 m, 1.4 m, 4 m)
  velocity = vec3(0 m/s, 1 m/s, -(24 m/s))
}`;
const BREAKING = `## Things that break

Give a body \`pieces\`, up to 200, and it can break. The material decides how: glass shatters round the blow, wood splits along its grain, brick comes apart in courses, steel hardly breaks at all. How hard it is comes from the measured toughness of the material, so a heavier or faster hit does more.

\`\`\`
${BREAK_EXAMPLE}
\`\`\`

- Hits from the physics break things by themselves. \`smash(Wall, point, 40 kJ)\` breaks one from code, and \`blast(point, 600 kJ)\` is an explosion that throws everything near it.
- What loses its support falls. A house of several bodies stands on itself: take away a corner and the floor above comes down.
- A body that other bodies rest on should be \`fixed = true\`. Broken pieces of it still fall.
- \`broken(Wall)\` is the share that has come away, from 0 to 1. \`clear(Wall)\` takes the rubble away, and \`Wall.active = true\` builds it up again.
- Dust, chips and the sound of it breaking come by themselves. About 300 pieces moving at once is comfortable on a phone.`;

const WEATHER = `## Weather, sky and sea

All of it is set in the world block, and can change as you play:

\`\`\`
state { wet = 0.0; }
world {
  rain = wet              // 0 to 1. Snow is the same: snow = 0.6
  wind = vec3(6 m/s, 0 m/s, 2 m/s)
  water = 0 m             // the level of the sea, for games that have one
  waves = 1.5 m           // from trough to crest
}
\`\`\`

- Rain wets the ground, makes puddles with rings in them, dims the sun, greys the sky and makes tyres slip: a wet road has about two thirds of its grip and a snowy one far less. Snow settles on whatever faces the sky. Roofs and glass keep both out.
- \`lightning(point)\` in tick makes a stroke and its flash; the thunder comes later, as late as the distance says.
- The sea has sharp crests, and waves that things float on are the waves you see. Whitecaps cover as much of it as sailors have measured for that wind, so a windy sea needs \`wind\` as well as \`waves\`.
- In view, \`clouds(0.4)\` sets fair-weather cloud, \`haze(2)\` the clearness of the air, \`sun(height, bearing)\` the time of day, and \`spray(point, amount)\` throws up water, such as behind a wheel.`;

const FILM = `## Films and trailers

\`koalistic film game.koala trailer.mp4 --time 12 --inputs '[{"for":3,"move":[0,1]},{"for":0.1,"jump":true},{"for":9}]'\`

The game is played exactly as scripted, and every picture gets the time it needs, so a slow computer makes as smooth a film as a fast one. The result is an MP4 with sound that sites and phones can play.

- \`--size 1920x1080\` is wide, \`1080x1920\` is tall for phones. \`--at 4\` starts the film 4 s into the script. \`--fps\` is 24, 25, 30, 50 or 60. \`--title "Name"\` changes the words over the first seconds, and \`--title ""\` leaves them out.
- It needs Chrome, Edge or Chromium on the computer. Without one it prints an address to open in any new browser, which makes the same film. KOALISTIC_BROWSER names a browser outright.
- On Linux, Chrome writes the sound as Opus, which some phones and sites don't take. \`ffmpeg -i trailer.mp4 -c:v copy -c:a aac out.mp4\` changes only the sound. Chrome and Edge on Windows and Mac write AAC, which plays everywhere.
- Players can do it too: Pause, then "Make a film", turns their last seconds of play into a film to save or share, on a phone as well.
- For a trailer, script the best ten seconds rather than the first ten. Give the game a camera state that a hidden button switches, so that the film can cut between views.`;

const TABLES = `## Levels and lists from a file

Anything with many rows, such as the pieces of thirty levels, reads better as a .csv file next to the game. Say which columns there are, and what they hold:

\`\`\`
enum Kind { Plank, Ice }
table Step = "steps.csv" { kind: Kind; x: m; high: cm; turn: deg; paint: color; lit: bool }
state { level = 0 }
keep { level }
body Slab[40] {
  shape = box(3 m, 0.3 m, 3 m)
  material = if Step[index].kind == Kind.Ice then ice else oak
  position = vec3(Step[index].x, Step[index].high, index * -4 m)
  facing = yaw(Step[index].turn)
  color = Step[index].paint
  fixed = true
  active = index < Step.size
}
\`\`\`

\`\`\`
kind, x, high, turn, paint, lit
0, 0, 20, 0, #a8815a, 0
1, 1.5, 65, 15, #dff4ff, 1
\`\`\`

- \`Step[i].x\` is one value, with its unit; \`Step.size\` is how many rows there are. \`let step = Step[i]\` names a whole row for a moment. Nothing can change a table while the game runs.
- An index past either end takes the nearest row, so spare bodies in a group need \`active = index < Step.size\`.
- An enum is written as its number, from 0; true and false as 1 and 0. Lines that start with \`#\` and a space are notes.
- Values in \`keep\` are known before the bodies are made. That is how one game holds many levels: keep \`level\`, and let the shapes and positions look it up.

## A game inside your own page

A page with its own menus can hold a game and drive it. This is how a title screen, a level list or a shop in HTML sits on top of the 3D picture.

\`\`\`js
import { compile } from './src/index.js';
import { loadFiles, playGame } from './src/player.js';
const { program } = compile(await (await fetch('roll.koala')).text());
const models = await loadFiles(program, async (name) => (await fetch(name)).arrayBuffer());
const game = playGame(document.querySelector('#game'), program, {
  models,
  bare: true,                                   // the picture alone; words and buttons are yours
  start: { level: 3 },                          // values for the names in keep
  inputs: () => ({ move: stick, jump: held }),  // what is pressed now
  ticked: (sim) => showScore(sim.read('score')),
});
await game.ready;                               // the first picture shows; take your loading screen away
game.restart({ level: 4 });
game.play('Ting');                              // one of the game's own sounds
\`\`\`

The first visit on a new device can take some seconds, while its graphics driver gets ready for the game. The page stays alive meanwhile and the game waits; later visits start at once.

\`game.film({ seconds: 15, shape: 'tall', title: 'My run' })\` gives an MP4 of the last seconds. \`game.sound = true\` turns the sound on; browsers allow that only after a tap or a key.
`;

const ASSETS = `## Models, voices and music from elsewhere

Most things can be built from shapes, materials and sound layers, and stay tiny. When you need something made elsewhere, put the file next to the game and name it.

| You want | Write | Files |
|---|---|---|
| a 3D model | \`shape = model("fox.glb", 0.6 m)\` in a body, or \`place(model("lamp.glb", 1 m), steel, at)\` in view | .glb (glTF 2.0), with its pictures, bones and movements; plain or packed with meshoptimizer |
| a movement stored in a model | \`animate(Fox, "Run", time)\` in view | inside the .glb |
| a voice, a sound or a song | \`sound Hello { file("hello.mp3") }\`, then \`play(Hello)\` | .mp3, .wav, .ogg, .m4a |
| real mountains | \`survey("valley.land", x, z)\` | made by \`koalistic survey\` from height data |

Free tools that make such files. They run on your own computer, and most want a strong graphics card. Licences change, so read them again before you sell anything.

- Models from a picture: TRELLIS and TRELLIS.2 by Microsoft (MIT) save .glb. Their WebP pictures show in the game but not in photographs, so for \`look\` save without WebP.
- Bones for a model: UniRig by VAST (MIT) takes and gives .glb.
- Movements: the Universal Animation Library by Quaternius (public domain) has hundreds, ready for .glb.
- Speech: Kokoro (Apache 2.0) writes .wav, and is small enough for an ordinary computer.
- Songs: ACE-Step 1.5 (MIT). Check that a song isn't close to a known one before you publish it.
- Whole landscapes and rooms: Infinigen by Princeton (BSD), through Blender.
- Tencent's HY-Motion and HunyuanVideo-Foley don't allow use, or use of what they make, in the European Union, the United Kingdom or South Korea.

Draco compression and Basis pictures can't be read. In Blender's glTF export, leave "Compression" off. Keep a model under 100,000 triangles and its pictures at 1024 x 1024 for phones.`;

const STUDIO = `## Making a whole game, step by step

This is a way of working for one agent, or for several that share the work. Each step ends with a check that a tool does, not an opinion.

1. **Brief.** Ask the person at most four questions, each with a usual answer: what you do in the game, how it should feel, how it looks, and how it ends. Write one page, \`BRIEF.md\`: their own words, the first minute of play, what makes it hard, the features, and what is left for later. Don't build what isn't in it.
2. **Greybox.** Bodies, controls and camera only, in plain shapes. Check: \`check\` is clean, \`run\` shows that each control does what the brief says, and \`look\` shows the player and where to go.
3. **Rules.** Winning, losing and starting again. Check: a \`goal\` for winning, an \`always\` for what must never happen, a \`playtest\` for each control, then \`test\` and \`explore\`. A goal no bot reaches is probably impossible.
4. **World.** Real materials, light, land, weather. Check: \`look\` from the game's own camera at the start, the middle and the end. The thing to do next has to stand out.
5. **Sound.** What touches already sounds. Add engines, music and signals. Check: \`listen\` to each one.
6. **Feel.** Change one number at a time, and \`run\` the same script before and after. Use \`tune\` for numbers that should match a measurement.
7. **Try it as a stranger.** \`play\` it on a phone. Can someone tell within ten seconds what to do?
8. **Hand over.** \`build\` it, \`film\` a trailer, and write a short note: each line of the brief marked done, missing or changed; what the bots found; and "not yet played by a person", until one has.

With several agents, split it by block, so that they don't write over each other: a director keeps \`BRIEF.md\` and says when a step is done; a designer owns \`state\`, \`tick\` and the rules; a builder owns \`body\`, \`joint\` and \`world\`; an artist owns \`view\`, \`hud\` and models; someone owns \`sound\` and \`music\`; and a tester owns the playtests, runs \`explore\`, and is never the one who wrote the code. Only one of them edits the file at a time. After each change run \`test\`, and go back if something that worked has stopped working.`;

const TOPICS = {
  rules: ['the whole grammar', () => RULES],
  example: ['a complete 3D game', () => `\`\`\`koala\n${EXAMPLE}\`\`\``],
  bodies: ['fields of a body, and the world block', () => `## Bodies\n\nEvery body has these fields, plus any of your own. All can be read and changed in tick, except shape, material and mass.\n\n${fields(BODY_FIELDS)}\n\n## The world block\n\n${fields(WORLD_FIELDS)}\n\n## Shapes\n\n${functions('shape')}`],
  land: ['endless mountains, roads, forests and real height data', () => LAND],
  breaking: ['walls, glass and houses that break, and explosions', () => BREAKING],
  weather: ['rain, snow, lightning, wind, clouds and the sea', () => WEATHER],
  materials: ['every real material', () => `## Materials\n\n${materials()}`],
  joints: ['ropes, hinges, wheels and other joints', () => `## Joints\n\n\`world\` can stand in for the second body. Joined bodies don't bump into each other.\n\n${functions('joint')}\n\nYou can read these from a joint:\n\n${fields(JOINT_FIELDS)}`],
  actions: ['what tick can do, and questions a game can ask', () => `## Acting on the world (tick only)\n\n${functions('act')}\n\n## Asking about the world\n\n${functions('ask')}`],
  view: ['camera, light, effects and words on screen', () => `## The view block (3D)\n\nBodies are drawn for you. Without a view block you still get daylight and a camera you can drag.\n\n${functions('view')}\n\n## The hud block\n\n${functions('hud')}\n\n## The draw block (2D)\n\nDistances are in metres with y up: \`camera(x, y, width)\`, \`background(color)\`, \`circle(x, y, r, color)\`, \`box(x, y, w, h, color)\` centred, \`line(x1, y1, x2, y2, thickness, color)\`, \`label(x, y, text or values...)\`.`],
  sound: ['sounds and music', () => `## Sounds\n\nThings that touch make the right sound by themselves. For the rest, write a \`sound\` block out of these layers:\n\n${functions('sound')}\n\nPlay them from tick with \`play(Ping)\` or \`play_at(Ping, position)\`, or keep one going from view with \`hear(Motor, position, pitch, volume)\`.`],
  tables: ['levels from .csv files, and games inside your own web page', () => TABLES],
  assets: ['3D models, voices and music made elsewhere, and free tools that make them', () => ASSETS],
  film: ['trailers: an MP4 of the game, with sound', () => FILM],
  studio: ['how to make a whole game, for one agent or several', () => STUDIO],
  maths: ['maths, vectors and rotations', () => `## Maths\n\nBuilt-in values: \`dt\` (length of one tick), \`time\` (seconds so far), \`PI\`.\n\n${list(OLD_FUNCTIONS.map(([n, a, h]) => `\`${n}(${a})\`: ${h}`))}\n${functions('any')}`],
  errors: ['what each error code means', () => `## Error codes\n\n${list(ERRORS.map(([c, h]) => `${c}: ${h}`))}\n\nMost errors come with the fix. \`koalistic fix\` applies the safe ones.`],
};
export const topics = Object.entries(TOPICS).map(([name, [about]]) => ({ name, about }));
export const guide = (topic) => (Object.hasOwn(TOPICS, topic) ? TOPICS[topic][1]() : null);

/** Tips that save an agent a few rounds of trial and error. */
export const WORKFLOW = `## How to work

1. Write the game in one \`.koala\` file. Start from the example and change it.
2. \`check\` it. Every mistake comes with a line, a reason and usually an edit; \`fix\` applies the safe edits.
3. \`run\` it with scripted inputs and watch values, to see that it does what you meant.
4. \`look\` at it. You get a photograph, even without a screen. Look early: a camera that points the wrong way is the most common mistake.
5. Add \`always\` rules, \`goal\`s and \`playtest\`s, then \`test\` and \`explore\`. Bots find what you didn't think of.
6. \`play\` serves it to a phone or computer, \`build\` packs it into one HTML file, and \`film\` makes a trailer.

For a whole game rather than a quick one, follow the steps under "Making a whole game".

Good to know:

- Weight comes from the material and the size. A 1 m steel cube weighs 7.85 tonnes, so scale forces with \`mass\`: \`push(b, dir * b.mass * 20 m/s^2)\`.
- For characters use a capsule with \`upright = true\`, and move them with \`walk\` and \`kick\`. For cars use a box and four \`wheel\` joints with about 60000 N/m and 5000 N*s/m.
- Bodies start where you put them, so place them just above the ground, not inside it.
- To spawn things, declare a group with \`active = false\`, then set \`position\`, \`velocity\` and \`active = true\` when you need one.
- For a long drive or a big view, use \`landscape\` instead of \`terrain\`. For a car with its own model, hide the body with \`visible = false\` and \`place\` the model and wheels in view; \`Wheel[0].position\` and \`Wheel[0].facing\` say where each wheel is.
- A few hundred moving bodies is comfortable. Fixed ones and sleeping ones cost almost nothing.`;

/** The whole guide as one text. */
export function fullGuide(version) {
  return `# Koalistic

> Koalistic is a free, open-source game programming language and engine, made to be written by people and by AI agents. One small text file gives you a 3D game with real physics, real materials, natural light, sound made from physics, and online play. It checks physical units, replays every run exactly, and sends bots to find bugs. Version ${version}, MIT license, by David Sandy.

- Website and playground: https://davidsandyofficial.github.io/koalistic/
- Guide: https://davidsandyofficial.github.io/koalistic/guide.html
- Source: https://github.com/davidsandyofficial/koalistic
- Author: https://davidsandyofficial.com/

This file describes the whole language, so a coding agent can write it without other sources.

## Set up

It needs Node.js 20 or later and nothing else: no packages, no graphics card, no screen.

\`\`\`
git clone https://github.com/davidsandyofficial/koalistic.git
node koalistic/bin/koalistic.js help
\`\`\`

As a tool server for agents (Model Context Protocol, over stdio), use the command \`node\` with the arguments \`["/path/to/koalistic/bin/koalistic.js", "mcp"]\`. It offers the tools guide, check, fix, run, look, listen, test, explore, film and build, and the prompts make_a_game, change_a_game and make_a_trailer. Every command also takes \`--json\`.

${WORKFLOW}

## A complete game

${guide('example')}

${RULES}

${['bodies', 'land', 'breaking', 'weather', 'materials', 'joints', 'actions', 'view', 'sound', 'tables', 'assets', 'maths', 'film', 'studio', 'errors'].map(guide).join('\n\n')}
`;
}
