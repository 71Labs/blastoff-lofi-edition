# Open world engine

A deterministic engine for walking, swimming and driving round a large world. The island (about
1 x 1 km) runs on it. Exported from game-core as the `openWorld` namespace.

Everything is integer millimetres. The world is always an argument: there are no module-level sizes
and no singletons, so a test can build a small world of its own.

| File | What |
| --- | --- |
| `field.ts` | the heightfield: a grid of any size and origin; height, slope and ground class at a point |
| `colliders.ts` | what stands on it: solids, platforms and decks in 8 m buckets; dynamic slots |
| `footing.ts` | what a body stands on: land, shallows, a deck, a roof, or deep water it swims in |
| `move.ts` | a body walking, sprinting, wading, swimming, jumping and falling, one tick at a time |
| `sight.ts` | whether one point can see another |
| `vehicles.ts` | five cars and a boat: steering, sliding along walls, crashes, getting out |
| `nav.ts` | the grid the foes find their way on, and A\* over it |
| `rules.ts` | the numbers a body moves by |
| `world.ts` | puts a field, its colliders, the water and the rules together |
| `imath.ts` | integer helpers |

Things to know before changing it:

- **Tick rate.** Speeds are per second and scaled by `rules.tickHz`; heights (a step, a wade, a
  jump's top) are not rates and stay the same at every tick rate. The island runs at 60 Hz.
- **Lowest index wins.** A query looks in every bucket its reach touches and answers with the
  lowest-index item that matches, so stacked platforms must be listed highest first.
- **Dynamic slots.** Doors, crates, lift cars and the bosses' seals are colliders on slots with an
  on/off bit and a height offset. The sim sets them from its own state before it queries
  (`campaign/sim.ts` `syncWorld`), so several states can share one world.
- **Nav is lazy.** Cells are built the first time a search reaches them, from the slots as they were
  when the grid was made. The grid is the same whatever order it is built in.
- **Nothing tunnels.** At 60 Hz the fastest car moves under 0.6 m a tick, less than any solid's depth
  plus the car's radius.

`test/open-world.test.ts` holds the invariants (never inside a solid, never a step too high) at 30
and 60 Hz.
