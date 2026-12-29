# Changelog

## 0.4.2 (2026-12-29)

A quick start on every computer. On a Windows PC with older built-in graphics (Intel HD 630), the first visit to a game with endless land went from minutes with a frozen page to under ten seconds with a live one.

- Fixed: games with endless land froze the page for minutes on Windows, the first time they were opened. The land is now written so that a driver gets it ready in seconds: all the noise that shapes it is worked out in one short loop, instead of being written out twenty times
- Everything a game is drawn with is got ready side by side, while the page stays alive. The game waits until its first picture shows, and `playGame` gives back `ready` for taking your own loading screen away
- Surfaces grow about four times faster, to the same pixels
- A change of picture quality gets ready behind the old picture, so the game no longer stops for it
- The fast level leaves out work that only the other levels need. Computers with older built-in graphics start there
- Fixed: the first second of a game was too dark

## 0.4.1 (2026-12-29)

What rebuilding a whole 30-level game in Koalistic taught us.

- `table Step = "steps.csv" { x: m; kind: Kind }` reads levels and lists from a file, with units. Values in `keep` are known before the bodies are made, so one game can hold many levels
- A game can live inside your own page: `playGame` takes `bare`, `start`, `inputs` and `ticked`, and gives back `restart(values)`, `play(sound)` and `film(options)`
- `bank(angle)` leans the camera, and `lens(20 mm, 44 mm)` has a second lens for upright phones
- Fixed: a thin splinter that spun fast could gain speed out of nothing, and fling whatever it touched into the distance. It needed a world without air to show
- Fixed: trees of another colour turned green far away
- Fixed: snow and puddles from the last level stayed on the ground of the next
- Starting again no longer works out or draws the land afresh, so it is immediate
- Phones draw boxes, balls and pillars with about a third of the triangles


## 0.4.0 (2026-12-29)

Things break now, weather comes over the hills, and any game can film itself. The new example, Wrecking Day, is a brick house and eight cannonballs.

**Things that break**
- `pieces = 60` lets a body break. Glass, wood, brick and stone each come apart their own way, and the measured toughness of the material decides how hard that is
- What loses its support falls. `smash`, `blast`, `broken` and `clear` in code; dust, chips and sound by themselves
- Energy can be written in kJ and MJ

**Weather, sky and sea**
- `rain` and `snow` in the world block: puddles, wet and slippery ground, snow that settles, grey skies. Roofs and glass keep them out
- `lightning(point)`, with thunder as late as its distance
- Clouds that drift and throw shadows on endless land
- Waves with sharp crests, whitecaps that match measurements from ships, and light through the top of a wave. Things float on the same waves you see

**Films**
- `koalistic film` makes an MP4 with sound from a script, for trailers
- Players can choose Pause, then "Make a film", to save or share their last seconds of play, on a phone as well

**Models**
- Pictures on models, and figures in the middle of a movement, now show in photographs
- Models packed with meshoptimizer, models with WebP pictures, and models that ask for extras such as lamps now load

**Sound**
- Walls muffle what is behind them, and rooms and halls echo as their size and materials say
- Crashes and explosions carry further

**AI agents**
- New guide topics: breaking, weather, assets, film and studio, a way to make a whole game step by step
- A `film` tool, and ready-made requests: make_a_game, change_a_game and make_a_trailer

**Tussock Pass**
- A weather button, wipers, a steering wheel that turns and dials that work

**Fixed**
- On phones, the sound and pause buttons ignored taps
- Knocks on endless land raised their dust in the wrong place

Replays of games with waves from older versions won't play back the same, since the waves have a new shape.

## 0.3.0 (2026-12-29)

Games can now have endless land. The new example, Tussock Pass, is a drive through mountains that never runs out.

**Endless land**
- `landscape(hills, 200 m, road, 7 m)`: you write the big shapes, and the engine carves gullies, lays the road and works out only what is near
- `steep`, `high` and `snowline` say what shows on cliffs and peaks
- Hills shade the valley, dim the haze in front of them and show up in shiny paint
- `scatter("pine", 7 m, forest)` spreads trees, bushes, tussock and stones, drawn in more detail the closer they are
- `land_height(x, z)` and `ridges(x, z)`
- `koalistic survey` packs real height data (GeoTIFF, .asc and .hgt) for `survey("valley.land", x, z)`

**Cars and models**
- Windows, clear coat and repaintable bodywork in `.glb` models
- `position` and `facing` on joints, so a game can draw its own wheels
- An original classic car, `examples/coupe.glb`, free to use under the MIT licence

**The language**
- `1/m` and `1/s` work as types: `fn bend(z: m) -> 1/m`
- Error K306: land shaped by something the graphics card can't work out

**Fixed**
- `koalistic play game.koala` now finds models and sounds when you're already in the game's folder
- Photo mode works with models on computers with more than one processor core

## 0.2.0 (2026-12-29)

Koalistic is now a 3D game engine as well as a language. Games written for 0.1 still work.

**The world**
- `body`: solid things with real physics, in nine kinds of shape, from boxes and terrain to `.glb` models
- 40 real materials. One word sets weight, grip, bounce, sound and looks
- Joints: ball, hinge, weld, slider, rope, spring, and wheels with real tyres
- Wind, drag, water with waves and floating, cloth, and finding a way round obstacles

**Seeing and hearing it**
- A real-time WebGL 2 renderer with sun, sky, clouds, shadows, reflections, grass, water, depth of field and lamps in lumens
- Photo mode: a path tracer that runs without a graphics card or a screen
- Sounds worked out from materials, engines, layered effects, and music written as notes
- `view` for the camera and light, `hud` for words

**Playing it**
- Keys, mouse, touch and gamepads, without any setup
- `players 4`: online play that hides the delay and stays in step, with a small room server built in
- `koalistic play` for a live preview on a computer or phone, and `koalistic build` for a single web page

**AI agents**
- `koalistic mcp`: a tool server for the Model Context Protocol, old and new versions
- `run`, `look`, `listen` and `fix`, and a guide written from the compiler's own tables

**Learning from the real world**
- `tune` and `match`: `koalistic fit` finds the values behind a measured movement
- A page that measures things in your own videos

**The language**
- Colors, rotations, enums, vec3 bodies, sticks and turns, actions, `sum`, `keep`, custom materials
- `vec3(0, 0, 0)` fits any unit, and `3 1/s` can be written down
- Error K305: whose input is this?

**The bots**
- They can use sticks, drive onwards and commit to a direction

Replays saved with 0.1 still play in 2D games.

## 0.1.0 (2026-12-28)

The first version.

- Physical units, checked before the game runs
- `sketch` and `ship` modes
- `always` rules, goals and playtests
- Bots that hunt for bugs, with shortened replays
- Exact, seeded simulation
- Command line: `new`, `check`, `test`, `explore` and `replay`, each with `--json` where it helps
- A browser playground
