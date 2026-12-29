# Koalistic

**Koalistic is a free, open-source game programming language with real 3D physics.** One small text file gives you a game with real materials, light, sound and online play. It checks your physical units, replays every run exactly, and sends in bots to find the bugs. It's made for people and AI agents.

[**Play the games**](https://davidsandyofficial.github.io/koalistic/#games) · [Guide](https://davidsandyofficial.github.io/koalistic/guide.html) · [Reference](https://davidsandyofficial.github.io/koalistic/reference.html) · [For AI agents](AGENTS.md)

[![Tests](https://github.com/davidsandyofficial/koalistic/actions/workflows/test.yml/badge.svg)](https://github.com/davidsandyofficial/koalistic/actions/workflows/test.yml)

![A red classic car on an empty mountain road, with golden tussock, pines and snowy peaks](assets/pictures/hero.webp)

That's [Tussock Pass](https://davidsandyofficial.github.io/koalistic/play.html?game=tussock-pass), an endless drive in about 250 lines of Koalistic, in the built-in photo mode. Here is a smaller game, and it's complete:

```
game "First Steps" ship
rate 60 Hz
input { jump, move: stick }

body Floor { shape = ground(); material = grass; fixed = true }
body Ball { shape = sphere(0.5 m); material = rubber; position = vec3(0, 2 m, 0) }
body Crate[10] {
  shape = box(0.8 m, 0.8 m, 0.8 m)
  material = pine
  position = vec3((mod(index, 5) - 2) * 1 m, 0.4 m + floor(index / 5) * 0.8 m, -6 m)
}

tick {
  push(Ball, vec3(move.x, 0, -move.y) * Ball.mass * 12 m/s^2)
  if jump.pressed and grounded(Ball) { kick(Ball, vec3(0, 5, 0) * Ball.mass * 1 m/s) }
}

view { chase(Ball, 7 m, 3 m) }
always "the ball stays in the world" { Ball.position.y > 0 m }
```

## What you get

- **Real materials.** `material = oak` sets the weight, grip, bounce, sound and looks. There are 40, and you can make your own.
- **Real physics.** Stacks, ropes, hinges, cars with real tyres, wind, water, cloth. It's tested against textbook formulas.
- **Things that break.** Say `pieces = 60`. Glass shatters, wood splits along its grain, brick comes apart in courses, and what loses its support falls.
- **Weather and sea.** Rain that makes puddles and slippery roads, snow that settles, lightning, drifting clouds, and waves with whitecaps that your boat really floats on.
- **Endless land.** Describe a valley in a few lines and get mountains with real-looking gullies, a road, forests and snow, for as far as you can drive. Or start from [real height data](https://davidsandyofficial.github.io/koalistic/guide.html#land).
- **Real light.** Sun, sky, shadows, reflections and lamps in lumens, live in a browser. A photo mode traces light rays for even better pictures.
- **Sound from physics.** Knocks, rolls, crashes and engines are worked out, not recorded. Walls muffle them and halls echo. Music is written as notes.
- **Online play.** Say `players 4`. There is no network code to write.
- **Controls for every device.** Keys, mouse, touch and gamepads work without setup.
- **Trailers.** `koalistic film` turns a script of button presses into a video with sound. Players can film their last seconds of play too, even on a phone.
- **Mistakes caught early.** Add a speed to a position and it won't compile. You get the line, the reason and the fix.
- **Bots that hunt for bugs.** Each bug comes back as a short replay that plays the same on any computer.
- **Learning from video.** [Measure a real ball](https://davidsandyofficial.github.io/koalistic/measure.html), and `koalistic fit` makes yours bounce the same way.

## Install

You need [Node.js](https://nodejs.org/) 20 or later. There are no other dependencies.

```bash
git clone https://github.com/davidsandyofficial/koalistic.git
cd koalistic
npm link                          # adds the koalistic command

koalistic new my-game.koala       # start a 3D game
koalistic play my-game.koala      # play it here, or on a phone on the same Wi-Fi
koalistic test my-game.koala      # run the playtests
koalistic explore my-game.koala   # send in the bots
koalistic build my-game.koala     # pack it into one web page
koalistic film my-game.koala      # make a trailer (this one needs Chrome or Edge)
```

`koalistic help` lists the rest.

## For AI agents

Agents usually write games blind. Koalistic gives them eyes, ears and hands:

| Tool | What it does |
|---|---|
| `guide` | The whole language on one page |
| `check`, `fix` | Mistakes with exact edits, and a way to apply them |
| `run` | Plays a script of button presses and reports any values |
| `look` | Returns a photograph of the game at any moment, without a screen |
| `listen` | Returns a sound, with its length, pitch and loudness in words |
| `test`, `explore` | Playtests, and bots that try to break the game |
| `film` | An MP4 of any moment, with sound |
| `build` | One web page, ready to share |

Connect them with the [Model Context Protocol](https://modelcontextprotocol.io/):

```json
{
  "mcpServers": {
    "koalistic": { "command": "node", "args": ["/path/to/koalistic/bin/koalistic.js", "mcp"] }
  }
}
```

The server only reads and writes inside the folder it's started in. Without it, agents can read [llms.txt](llms.txt) and use the commands with `--json`. For a whole game, pick the ready-made request `make_a_game`, or read [the studio steps](https://davidsandyofficial.github.io/koalistic/reference.html#making-a-whole-game-step-by-step): a brief, then seven steps that each end with a check. There's also a ready-made [skill](skills/koalistic/SKILL.md), and [AGENTS.md](AGENTS.md) has the details.

## Hunting for bugs

```koala
game "Leaky Wall" ship

input { right, boost }

state {
  x = 0 m
  vx = 0 m/s
}

tick {
  if right { vx += 20 m/s^2 * dt } else { vx = 0 m/s }
  let speed = if boost then vx * 6 else vx
  x += speed * dt
  if x > 9.8 m and x < 10 m { x = 9.8 m }   // the bug: fast players skip this
}

always "stays behind the wall" { x <= 10 m }
```

```text
$ koalistic explore examples/leaky-wall.koala
BUG   the rule "stays behind the wall" was broken
      Shortest replay: 0.42 s
      hold right + boost 25 ticks
```

## How it did on 14 planted bugs

We put the same bugs into the same small game, written in Koalistic and in JavaScript. Run it yourself with `npm run bench`.

| Planted bug | JavaScript | JavaScript + hand-written rules | Koalistic |
|---|---|---|---|
| Gravity forgets to use dt | missed | missed | caught, before running (K201) |
| Adds a position to a speed | missed | missed | caught, before running (K201) |
| Compares metres with screen pixels | missed | caught, left the map | caught, before running (K201) |
| Uses degrees where radians belong | missed | missed | caught, before running (K203) |
| Drawing changes the game | missed | missed | caught, before running (K301) |
| A misspelled variable | caught, crashed: ReferenceError | caught, crashed: ReferenceError | caught, before running (K101) |
| A function that calls itself forever | caught, crashed: RangeError | caught, crashed: RangeError | caught, before running (K302) |
| Moving fast skips through the wall | missed | caught, left the map | caught, bots, 1.68 s replay |
| Jumping works in mid-air | missed | caught, left the map | caught, bots, 0.62 s replay |
| Divides by zero when touching the wall | missed | caught, pull is not a real number | caught, bots, 1.68 s replay |
| The platform is too high to reach | missed | missed | caught, bots: goal never reached |
| Gravity is 19 when it should be 24 | missed | missed | missed |
| A coin counts twice | missed | missed | missed |
| Left and right are swapped | missed | missed | missed |
| **Caught** | **2 of 14** | **6 of 14** | **11 of 14** |

"Hand-written rules" means a map check and a finite-number check, added by hand. The last three bugs have correct units and break no rule, so nothing noticed them. A playtest could.

This is a demonstration, not independent evidence. The same project made the language, the game and the bugs.

## What it can't do yet

Koalistic suits small and medium games, prototypes, physics experiments and games made with AI agents. It is not a replacement for Unity or Unreal Engine.

- It's comfortable with a few hundred moving things, not a city. It uses one processor core and a browser's graphics
- There is no visual editor
- Things break, but nothing dents or bends, and cloth doesn't push on solid things. About 300 loose pieces at once is a comfortable limit
- People and animals only move the way their model was animated. They don't stumble or fall by themselves yet
- The sun and one spotlight cast live shadows. Photo mode does every lamp
- `.glb` models with Draco compression or Basis pictures can't be read, and WebP pictures on a model show in the game but not in photo mode
- Online rooms need one computer running `koalistic play`
- Films need a browser with video tools: a new Chrome, Edge, Safari or Firefox
- It has been tested in Chrome with software graphics. Speed on real phones varies, and it lowers its own quality to keep up
- Bots can miss bugs, so a clean report is a good sign and not a guarantee

## Questions

**What does the name mean?** Koala plus ballistic: a friendly animal and the physics of things that fly.

**Is it fast?** A test with 200 falling bodies takes about 4 ms a tick on an ordinary server processor, out of the 16 ms there are at 60 frames a second. Things that come to rest cost almost nothing.

**How do bots climb a level that random button mashing can't?** The first bots play at random. The rest carry on from situations that were rarely seen, an idea borrowed from [Go-Explore](https://arxiv.org/abs/1901.10995).

**How can I help?** Try to break it. Bugs and small games are both welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Made by David Sandy

Koalistic is a project by [David Sandy](https://davidsandyofficial.com/), who makes free browser games and music tools.

- [Koala Roll](https://davidsandyofficial.com/koala-roll/): roll a koala through 3D courses in the sky
- [Sandy Music Lab](https://sandymusiclab.com/): free guitar and music tools
- [Narrow Gate JC](https://narrowgatejc.com/): free Bible studies and daily devotionals

## License

[MIT](LICENSE). [THIRD_PARTY.md](THIRD_PARTY.md) has the one piece of code that came from elsewhere, and thanks for the ideas.
