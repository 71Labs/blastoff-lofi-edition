# The Royale

Twenty yetis drop onto one island. The last one standing wins. You play one; the computer plays the
other nineteen. Each match is Medium or Hard, and you find out which by playing it.

## The match

1. **Pick a landing.** Tap the map on the drop screen, or leave it and steer on the way down.
2. **Fall.** Everyone jumps from the rocket. Lie flat to glide a long way, or hold Shift (the dive
   button on a phone) to go down headfirst. You slow up by yourself just above the snow.
3. **Find a gun.** You land with a Popper. The other four lie around the island in four rarities. Walk
   over one to take it when you have room; use the button to swap.
4. **Stay out of the blizzard.** It opens round the whole island and closes in five steps, and hurts more
   each time. The white circle is where it stops next.

There are six places to land: Launch Plaza, Momo Market, Fuel Works, Frozen Falls, the Airstrip and
Icicle Cove. The island is about 240 metres across.

## The guns

All five shoot snow, and all of them keep firing while you hold the button.

| Gun | Kind | Good at | Rounds |
| --- | --- | --- | --- |
| Popper | Pistol | What you land with | 12 |
| Flurry | Submachine gun | Close and quick | 30 |
| Frostline | Rifle | Most things | 30 |
| Avalanche | Shotgun | Very close | 6 |
| Icicle | Sniper, with a scope | A long way off | 5 |

**A round is a real thing.** It leaves the muzzle at its own speed, takes time to get there and falls on
the way. When it hits, it bursts, and some of it sticks: to walls, cars, the ground and yetis. Heads take
more.

**Aiming.** The gun is always turned to where the crosshair's middle really lands, drop included, so what
you point at is what you hit. "Adjust aiming", on the drop screen and in the pause menu, sets how fast
you turn, how fast you turn while aiming, and how much help you get (off, light or strong).

## What else you can use

- **Abilities:** Fly (F), Magnet (C) and Freeze (Q), each with a few charges.
- **Shield and health:** shield cells and fizz.
- **Cars:** five kinds. They stop rounds, take damage, and hurt whoever they hit.
- **Water and heights:** you can swim, and climb the ladders.

## In the code

- `packages/game-core/src/royale` is the engine: `world.ts` (the island), `rules.ts` (every number in the
  mode), `match.ts` (one tick), `vehicles.ts`, `bots.ts` and `nav.ts`. It runs 30 times a second in whole
  millimetres, so a seed and the same presses always replay the same match.
- `apps/web/src/game/royale` draws it. `session/aim-point.ts` works out where a shot should go,
  `scene/rifle-hold.ts` puts both hands on the gun, and `scene/snow-fx.ts` is the snow.
- `scripts/guns` makes the guns in Blender. `packages/game-core/test/royale-balance.ts` plays whole matches
  to see how hard they are.
