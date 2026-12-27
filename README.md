<p align="center"><img src="docs/hero.jpg" alt="Lofi, a white-furred yeti with a blue face, plants a yellow flag on a block of ice while his crew cheers"></p>

# Lofi Chronicles

**Ten thousand years in the ice, and he's finally awake.**

Lofi Chronicles is a browser game about [Lofi the Yeti](https://lofitheyeti.com), made by fans. It has
quick 3v3 battles on a frozen lake, and an open island about a kilometre across with a story to follow,
cars to take and two very large bosses. It runs on a computer or a phone, with nothing to install and
no account.

**[Play it now at playblastoff.fun](https://www.playblastoff.fun)**

[The story](#the-story) · [3v3 battles](#3v3-battles) · [The island](#the-island) ·
[Phones and controllers](#phones-and-controllers) · [Run it](#run-it) · [Controls](#controls) ·
[How it is built](#how-it-is-built) · [Tests](#tests) · [Credits](#credits)

More detail: [the 3v3's rules](docs/BATTLES.md) · [a guide to the island](docs/ISLAND.md) ·
[how the code works](docs/ARCHITECTURE.md)

## The story

Lofi fell asleep in the Himalayas and the ice closed over him. Ten thousand winters later it cracks
open, and he wakes up on an island he doesn't know. The beacon is dark. His family is scattered from
the cove to the lighthouse. And the ice let other things go too.

Find the others, light the beacons, and work out what the last signal was trying to say.

![The front page, with Lofi and his crew in the snow](docs/home.jpg)

## 3v3 battles

Two crews of three, one frozen lake and not enough fuel. A match takes about two minutes.

![Picking a crew of three from fifteen yetis](docs/crew.jpg)

**Pick your crew.** There are 15 yetis in six roles, and each has a perk with a catch. Drift is faster
with a cell in hand but slower without. Echo shields from furthest away, but less often. Then choose
who to face: the Snow Pups (easy), Icewall or Avalanche (medium), or Frostbite (hard).

![A battle on the frozen lake](docs/battle.jpg)

**Fill your rocket.** Grab fuel cells, carry up to three, and stand at your own rocket for a second to
load each one. A full pack slows you down, and a hit knocks fuel loose. First to 20 wins. If nobody
gets there in 90 seconds, the fuller rocket does, and a tie goes to 20 seconds of overtime.

![Lofi flying over the lake](docs/fly.jpg)

**Use what you've got.** You run one yeti. Your two crewmates play themselves and follow your orders:
rush, regroup or defend. You also carry three abilities: Fly, Magnet and Freeze.

![The results, with every yeti's numbers](docs/results.jpg)

**See how it went.** The results show the fuel each yeti banked and grabbed, the hits they landed and
what they dropped.

Every rule and every yeti's perk is in [docs/BATTLES.md](docs/BATTLES.md).

## The island

One open world, about a kilometre across, with no loading once you're in.

![The island from the air](docs/island.jpg)

**Follow the story, or don't.** Eight main quests lead from Thaw Cove, where the ice let Lofi go, to a
rocket that never left the ground. There are eight side quests, and nothing makes you hurry.

![Talking to Drift on the pier](docs/talk.jpg)

**Find the family.** Drift, Juniper, Pema, Boulder, Momo, Flint, Nima and Tashi each know a piece of
what happened. You talk to them, choose what to say, and the journal keeps track.

| | |
| --- | --- |
| ![An orange sports car on the coast road](docs/drive.jpg) | ![Lofi steering a boat](docs/boat.jpg) |
| **Take any car.** Sports, muscle, SUV, pickup or a six-wheel truck. If it's parked, it's yours. | **Go out on the water.** Boats wait at the cove and by the sea caves, and there are six kinds of fish. |
| ![Lofi riding a zip line](docs/zip.jpg) | ![The island's map](docs/map.jpg) |
| **Climb to the top.** Ladders, ledges, jump pads and nine zip lines. The longest are off Signal Hill. | **Light the beacons.** There are six. Rest at one, then travel back to it from the map. |

**Fight what woke up.** Watch for the wind-up, dodge, and hit back while they recover.

| | |
| --- | --- |
| ![Lofi fighting an ice golem](docs/fight.jpg) | ![A frost wisp in the air](docs/wisp.jpg) |
| **Ice golem.** Holds still before it swings. | **Frost wisp.** Fires at where you're standing, then dips to recharge. |
| ![A Bulwark behind its wall of ice](docs/bulwark.jpg) | ![Upgrades at the workbench](docs/workbench.jpg) |
| **Bulwark.** All ice at the front. Break its guard with a heavy strike, or get behind it. | **The workbench.** Scrap pays for a stronger staff, a better flask, more stamina and a quicker rally. |

**Two bosses.**

| | |
| --- | --- |
| ![Frosttusk, a mammoth made of ice](docs/frosttusk.jpg) | ![The Frostwarden, a crowned giant of ice](docs/frostwarden.jpg) |
| **Frosttusk** has taken over the Container Yard. | **The Frostwarden** stands between you and the rocket. |

![The journal: quests, lore and how much of the island you've found](docs/journal.jpg)

**There's a lot to find:** 24 pieces of a broken signal, 8 of Momo's hidden tins, 5 golem outposts, 4
trials against the clock and 11 looks for your staff. Your island is saved in the browser as you play.

Places, quests, people, vehicles, foes, trials and fish are all in [docs/ISLAND.md](docs/ISLAND.md).

## Phones and controllers

| | |
| --- | --- |
| ![The island on a phone](docs/phone-island.jpg) | ![A 3v3 on a phone](docs/phone-battle.jpg) |

Hold the phone sideways and play with two thumbs. The game checks what the device can draw and picks
low, medium or high graphics; you can change it in the pause menu. PlayStation, Xbox and Switch
controllers work too, with rumble where the browser allows it.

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

There is a longer tour in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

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
docs                      the guides and pictures
scripts                   how the yetis, clips, map and textures are made
```

## Tests

```sh
pnpm test         # the engine's tests, then the game's
pnpm typecheck
```

They need no browser. `.github/workflows/ci.yml` runs both, and a production build, on every push.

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
