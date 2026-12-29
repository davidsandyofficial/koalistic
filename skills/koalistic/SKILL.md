---
name: koalistic
description: Make 2D and 3D games with real physics in the Koalistic language, and check them without a screen. Use when someone asks for a game, a physics simulation or a 3D scene in Koalistic, or mentions a .koala file.
---

# Making games with Koalistic

A Koalistic game is one `.koala` text file with real units, real materials and built-in physics, light, sound and online play.

## Set up

Koalistic needs Node.js 20 or later and nothing else.

```
git clone https://github.com/davidsandyofficial/koalistic.git
```

Below, `koalistic` stands for `node koalistic/bin/koalistic.js`. If the koalistic tool server is connected, use its tools instead: guide, check, fix, run, look, listen, test, explore, film and build.

## Steps

1. Run `koalistic guide` and read it. It is the whole language on one page. Don't guess the syntax from other languages.
2. Run `koalistic new game.koala` for a working start, or copy the example in the guide.
3. Change one thing at a time, then `koalistic check game.koala`. Errors say what to write instead, and `koalistic fix game.koala` applies the safe edits.
4. `koalistic look game.koala shot.png --at 2` and view the picture. Fix the camera and the placement before anything else.
5. `koalistic run game.koala --inputs '[{"for":1,"move":[0,1]}]' --watch Hero.position` to check that the controls do what you meant.
6. Add `always` rules, `goal`s and `playtest`s. Run `koalistic test` and `koalistic explore`, and fix what the bots find.
7. Hand it over with `koalistic play game.koala` (it prints an address for phones on the same network) or `koalistic build game.koala` (one web page).

For driving, flying or exploring, use `landscape`: endless mountains, a road and forests from a few functions. `koalistic guide land` explains it.

For a whole game rather than a quick one, follow `koalistic guide studio`: a one-page brief, then steps that each end with a check. `koalistic guide assets` says how to bring in 3D models, voices and music, and `koalistic film game.koala trailer.mp4` makes a trailer.

## Mistakes to avoid

- Forward is -z and up is +y. A body's position is its middle, so a 1 m box on the ground sits at y = 0.5 m.
- Scale forces by mass: `push(b, direction * b.mass * 12 m/s^2)`.
- Only `tick`, and functions without `->`, can change the game. `view` and `hud` only show it.
- `s`, `m`, `g` and other units can't be names. Write `size`, not `s`.
- Say what is still missing. A clean report from the bots is a good sign, not a proof.
