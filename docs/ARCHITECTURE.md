# How the code works

The repo is a pnpm workspace with two packages:

- `packages/game-core`, the engine: the rules of all three modes, with no graphics and no browser in it.
- `apps/web`, the game: a Next.js app that draws the engine, plays its sounds and reads your input.

```
keyboard, touch, pad ──> input ──> engine tick ──> state and events ──> three.js scene
                                   (game-core)                     ├──> HUD and menus (React)
                                                                   └──> sound (Web Audio)
```

## The engine

**It is deterministic.** Positions are whole millimetres, time is whole ticks, and anything random
comes from a seeded generator. The same seed and the same presses always give the same game. That keeps
play independent of the frame rate, and it makes the tests strong: they replay whole battles, and the
whole main story, and compare the result with a recorded fingerprint.

**The 3v3** (`packages/game-core/src`) steps the match, the rules, each yeti's perk and the crews that
play themselves.

**The Royale** (`royale`) runs twenty bodies 30 times a second: falling, snow in flight, cars, the
blizzard and the nineteen that play themselves. See [ROYALE.md](ROYALE.md).

**The island** is in two layers. `open-world` knows about walking, driving, collisions and finding a
path in a large world. `campaign` adds this island on top: its terrain and buildings, climbing, foes,
bosses, quests, conversations, fishing, trials, upgrades and saves. The chapter's own content, such as
where a golem stands or what Drift says, is data in `campaign/chapters/ch1`.

## The game

| Folder in `apps/web/src/game` | What it does |
| --- | --- |
| `session` | The 3v3's loop and settings, and the device check that picks the graphics |
| `battle`, `arena` | The 3v3's scene, camera and frozen lake |
| `open-world` | The island's scene, camera, story, map and HUD |
| `royale` | The Royale's scene, aiming, snow, map and HUD |
| `account` | Signing in and keeping progress ([accounts.md](accounts.md)); its server half is `apps/web/src/server` |
| `scene`, `actors`, `vfx` | What the modes share: the yetis, plants, light and effects |
| `input` | Keyboard and mouse, touch and controllers, all turned into the same input |
| `audio` | Sound effects, music and the island's ambience |
| `ui` | The front page, the hub and its leaderboard, menus and shared components |

The picture is drawn with [three.js](https://threejs.org) through
[react-three-fiber](https://r3f.docs.pmnd.rs). The engine ticks at its own fixed pace, and the scene
blends between the last two ticks, so movement is smooth at any frame rate.

## Keeping it fast

- **Graphics that fit.** The game reads which GPU the browser is using and picks low, medium or high.
  If frames start to slip, it lowers the resolution a little, and raises it again when it can.
- **One light body for everyone.** The whole crew shares a single yeti mesh, coloured and dressed per
  character.
- **Draw many things at once.** Trees, rocks and props of the same kind are drawn as one batch, and
  only the ones in view.
- **Detail where you are.** Far buildings use simple stand-ins, and the detailed ones load as you get
  closer.
- **Survives a graphics reset.** If the browser drops the GPU, as phones sometimes do, the scene is
  rebuilt and the game goes on.

## How the art is made

| Script | What it makes |
| --- | --- |
| `scripts/yeti` | The yetis. `sculpt.py` describes Lofi as a mathematical shape; Blender renders it with fur for the pictures, and the same shape becomes the light mesh used in the game. |
| `scripts/guns` | The five snow guns, built and baked in Blender |
| `scripts/clips` | The front page's clips, filmed in the running game |
| `scripts/map` | The island's map, painted from the engine's own terrain |
| `scripts/arena` | The frozen lake's textures |
| `scripts/world` | The far stand-ins for the island's buildings |

What they make is already in the repo, so you only need them to change the art.

## Tests

There are 1,717 tests: 574 for the engine, 1,104 for the game and 39 for the Move contract. They cover the rules, the balance of
the crews, a scripted run through the whole main story, saves, accounts, the leaderboard, ranked matches played again, input, the HUD and the graphics
settings.

```sh
pnpm test
pnpm typecheck
```
