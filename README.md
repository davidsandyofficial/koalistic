# Koalistic

**Koalistic is a small, open-source game programming language that playtests your game.** It checks physical units before anything runs, replays every run exactly, and sends in bots to break your rules. Each bug comes back as the shortest replay the bots could find.

[**Try it in your browser**](https://davidsandyofficial.github.io/koalistic/) · [Language guide](https://davidsandyofficial.github.io/koalistic/guide.html) · [For coding agents](llms.txt)

[![Tests](https://github.com/davidsandyofficial/koalistic/actions/workflows/test.yml/badge.svg)](https://github.com/davidsandyofficial/koalistic/actions/workflows/test.yml)

![Koalistic, a game language that playtests your game. A ball breaks through a wall under the rule it broke](assets/social.png)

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

## What it does

- **Checks units.** Forget to multiply by `dt`, or add a speed to a position, and it won't compile. You get the line, the reason and the fix.
- **Hunts for bugs.** You write rules such as `always "on the map" { x > 0 m }`. Hundreds of bots try to break them.
- **Shows when a goal looks impossible.** Name a goal and see how many bots reached it.
- **Replays exactly.** The same game, seed and inputs give the same state, bit for bit. Saved replays tell you when a bug is fixed.
- **Always finishes a tick.** There are no endless loops and no recursion.
- **Lets you sketch first.** `sketch` turns unit mistakes into warnings. `ship` makes them errors.

## Install

You need [Node.js](https://nodejs.org/) 20 or later. There are no other dependencies.

```bash
git clone https://github.com/davidsandyofficial/koalistic.git
cd koalistic
npm link                          # adds the koalistic command

koalistic new my-game.koala       # make a starter game
koalistic check my-game.koala     # find mistakes without running it
koalistic test my-game.koala      # run the playtests
koalistic explore my-game.koala   # send in the bots
```

You can also use it from JavaScript:

```js
import { compile, explore } from 'koalistic';

const { ok, diagnostics, program } = compile(source);
if (ok) console.log(explore(program).bugs);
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

Koalistic 0.1 is early. It suits small 2D games, prototypes and working out game physics. It is not a replacement for Unity or Unreal Engine.

- No 3D renderer, sound, networking or asset pipeline
- Entities have a fixed count, and there are no text values in state
- Bots can miss bugs, so a clean report is a good sign and not a guarantee
- Exact replay is tested on Linux, macOS and Windows with Node.js 20, 22 and 24. Browsers should match, but aren't tested automatically yet

## Questions

**What does the name mean?** Koala plus ballistic: a friendly animal and the physics of things that fly.

**Can an AI coding agent write it?** Yes. [llms.txt](llms.txt) describes the whole language in one file, and every command has a `--json` option.

**How do bots climb a level that random button mashing can't?** The first bots play at random. The rest carry on from situations that were rarely seen, an idea borrowed from [Go-Explore](https://arxiv.org/abs/1901.10995).

**How can I help?** Try to break it. Bugs and small games are both welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Made by David Sandy

Koalistic is a project by [David Sandy](https://davidsandyofficial.com/), who makes free browser games and music tools.

- [Koala Roll](https://davidsandyofficial.com/koala-roll/): roll a koala through 3D courses in the sky
- [Sandy Music Lab](https://sandymusiclab.com/): free guitar and music tools
- [Narrow Gate JC](https://narrowgatejc.com/): free Bible studies and daily devotionals

## License

[MIT](LICENSE)
