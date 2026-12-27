# Lofi Chronicles

<p align="center"><img src="docs/hero.jpg" alt="Lofi, a white-furred yeti with a blue face, plants a yellow flag on a block of ice while his crew cheers"></p>

**Play it now: [playblastoff.fun](https://www.playblastoff.fun)**

A browser game about Lofi the Yeti. He has thawed out of the ice after ten thousand years, and the
foes who were frozen with him have woken up too. It is made by fans and is not an official Lofi game.

There are two ways to play, both on a computer or a phone, with nothing to install and no account:

- **3v3.** You and two crewmates against a rival crew the computer runs. Carry fuel cells home and
  stand at your own rocket to load them. First to 20 wins; if nobody gets there in ninety seconds,
  the fuller rocket does. You can fly, pull loose fuel to you, freeze rivals, and give your
  crewmates orders. There are 15 yetis in six roles, and four rival crews from easy to hard.
- **The island.** An open world about a kilometre across: eight places, cars and boats to take,
  things to climb, beacons to light, camps and outposts to clear, fish to catch, four trials against
  the clock, and two bosses, Frosttusk and the Frostwarden. Your progress is saved in the browser.

| | |
| --- | --- |
| ![Two crews of yetis racing for fuel on a frozen lake](docs/battle.jpg) | ![An orange car on a snowy road](docs/drive.jpg) |
| ![Lofi fighting on the island](docs/fight.jpg) | ![Frosttusk, one of the two bosses](docs/frosttusk.jpg) |

## Run it

You need [Node](https://nodejs.org) 22 or newer and [pnpm](https://pnpm.io) 10.

```sh
pnpm install
pnpm dev        # http://localhost:3000
```

`pnpm dev:lan` also serves it to a phone on the same network. `pnpm build` then `pnpm start` runs the
production version.

## Controls

| | On the island | In a 3v3 |
| --- | --- | --- |
| WASD | Move or drive | Move |
| Shift | Sprint or boost | Sprint |
| Space | Jump | Jump |
| Click | Strike (hold for a heavy one) | Pulse a rival |
| E | Use, grab, ride or talk | Magnet |
| Q | Dodge | Freeze |
| F | Rally | Fly |
| Tab | Lock on | Switch yeti |
| C | | Dash |
| R | Drink a flask | |
| M | Map | |
| 1 2 3 | | Rush, regroup, defend |
| Esc | Pause | Pause |

On a phone, hold it sideways and play with two thumbs. PlayStation, Xbox and Switch controllers work
too, with rumble where the browser allows it.

## How it is built

- **The engine** (`packages/game-core`) is plain TypeScript with no graphics in it. Positions are
  whole millimetres, time is whole ticks, and chance comes from a seed, so the same presses always
  play out the same way. The tests lean on that: they replay whole battles and the whole island and
  compare the result with a recorded fingerprint.
- **The game** (`apps/web`) is a Next.js app that draws the engine's state with three.js and
  react-three-fiber, and turns the keyboard, touch or controller into the engine's input. It measures
  the device and picks graphics to suit.
- **The yetis** are written, not modelled by hand. `scripts/yeti/sculpt.py` describes Lofi as a
  mathematical shape. Blender renders it with real fur for the pictures on the site, and the same
  shape is boiled down to one light mesh that the whole crew shares in the game, each with their own
  colours and gear.
- **The clips** on the front page are filmed in the game itself. `scripts/clips/film.mjs` plays short
  scenes in a real browser and records the canvas; `publish.py` cuts them into loops.
- **The map and the arena's textures** are painted by code too, in `scripts/map` and `scripts/arena`.

The yeti, clip, map and texture scripts are only needed to change the art: what they make is in the
repo. They use Python 3 with NumPy and Pillow, Blender, FFmpeg, and Chrome through Playwright.

## Where things are

```
apps/web/src/app          pages: the front page, /play (3v3) and /world (the island)
apps/web/src/game
  session, battle, arena  the 3v3: its loop, camera and arena
  open-world              the island: walking, driving, fighting, story, map and HUD
  scene, actors, vfx      the shared scene kit, the yetis and effects
  input, audio, ui        controls, sound, menus and the front page
packages/game-core/src    the 3v3's engine
  open-world              the engine for walking and driving round a large world
  campaign                the island itself: terrain, foes, bosses, quests, saves
scripts                   how the yetis, clips, map and textures are made
```

## Tests

```sh
pnpm test         # the engine's tests, then the game's
pnpm typecheck
```

They need no browser. CI runs both, and a production build, on every push.

## Credits

Lofi the Yeti belongs to his creators: [lofitheyeti.com](https://lofitheyeti.com),
[@lofitheyeti](https://x.com/lofitheyeti). This project is not affiliated with them.

The lettering is [Gluten](https://fonts.google.com/specimen/Gluten) and
[Manrope](https://fonts.google.com/specimen/Manrope), both under the SIL Open Font License. The game
is built on Next.js, React, three.js, react-three-fiber, drei, zustand and Tailwind CSS, all under the
MIT licence.

Much of the art and sound was made with AI tools, then edited, packed and placed by us:

- The buildings, vehicles and the 3v3's props are Tripo models, made through Higgsfield.
- The yetis' skeleton and their animations come from Meshy. The yetis themselves are written in code.
- The music and sounds are from ElevenLabs and from Higgsfield (Seed Audio and Sonilo), and a few
  effects are synthesized.

The 3v3's rules and parts of the island's engine began in an earlier game by the same team. The yetis,
the look, the arena, the snowy island and its foes were made for this one.

## Licence

The code is under the [MIT licence](LICENSE). The pictures, models, sounds and the Lofi character are
not: see [LICENSE-ART.md](LICENSE-ART.md).
