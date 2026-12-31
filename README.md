<p align="center"><img src="docs/hero.jpg" alt="Lofi, a white-furred yeti with a blue face, plants a yellow flag on a block of ice while his crew cheers"></p>

# Play BlastOff - Lofi Edition

**Ten thousand years in the ice, and he's finally awake.**

A browser game about [Lofi the Yeti](https://lofitheyeti.com), made by fans for the CLAY Hackathon III.
Quick 3v3 battles on a frozen lake, a Royale where twenty yetis drop in and one is left standing, and an
open island about a kilometre across with a story, cars and two very large bosses. It runs on a computer or
a phone. There's nothing to install, and you don't need an account.

**[Play it now at playblastoff.fun](https://www.playblastoff.fun)**

## At a glance

| | | Where to check |
| --- | --- | --- |
| **Three games in one** | 3v3, a 20-yeti Royale and an open world, sharing one crew | [playblastoff.fun/hub](https://www.playblastoff.fun/hub) |
| **Scores you can trust** | The browser never reports a score. The server replays every ranked match from the player's inputs and counts only what it finds | [`server/matches.ts`](apps/web/src/server/matches.ts), [`game/ranked`](apps/web/src/game/ranked) |
| **Matches anyone can check** | Each ranked match is written to our Move contract on Sui's testnet. Your browser can play it again and compare | [The contract](https://suiscan.xyz/testnet/object/0x0fc2ad17a6aa5a89f46e73dae640a3c58a32a72dc6b830425d9e44b7a9c6ed6a), [docs/PROOF.md](docs/PROOF.md) |
| **Accounts on Sui, without a wallet** | A passkey is a Sui address. Your face or fingerprint signs you in: no app, no seed phrase, no fee | [docs/accounts.md](docs/accounts.md) |
| **Getting ready for quantum computers** | A passkey player can add a second, post-quantum key (ML-DSA-65), checked against NIST's published values. Signing in then takes both | [`server/accounts`](apps/web/src/server/accounts), [the plan](docs/plans/post-quantum.md) |
| **Live DeepBook Predict markets** | Storm Calls: say whether Bitcoin settles above or below the line of a real market on Sui mainnet. For points only, with the market's own odds and its own settlement | [Try it on the hub](https://www.playblastoff.fun/hub), [`server/calls`](apps/web/src/server/calls), [the plan](docs/plans/deepbook-predict.md) |
| **Bitcoin on Sui, with Hashi** | Link a Sui wallet that holds Hashi's Bitcoin and Lofi wears gold: a look, never an advantage. The Thaw follows a Hashi deposit on test networks | [`server/bitcoin`](apps/web/src/server/bitcoin), [`game/thaw`](apps/web/src/game/thaw), [the plan](docs/plans/hashi.md) |
| **Our own engine** | Deterministic and whole-number: the same presses give the same match in every browser and on the server | [`packages/game-core`](packages/game-core) |
| **Tested** | 1,717 automated tests, run with one command | [Tests](#tests) |
| **Not our first** | Our previous game had 731 players and 2,810 battles started | [What we did before](docs/PREVIOUS-GAME.md) |

## Check it in five minutes

1. **Play.** Open [the hub](https://www.playblastoff.fun/hub) and start a 3v3 against the Snow Pups. It takes about two minutes, with no sign-in.
2. **Get ranked.** Press "Sign in", create a passkey, and play one more. The results say "Checked by the server and counted", and you're on the board.
3. **Check that match yourself.** Press "See the proof", then "Check it yourself". Your browser reads the record from Sui and plays the match again.
4. **Make a Storm Call.** On the hub, signed in, pick "Call up" or "Call down". It settles within a minute or so, at the price the protocol records on Sui. If both buttons say "Closed", that line is as good as decided: wait for the next one.
5. **Or stay in a terminal.** This checks a real recorded match against Sui, with no account:

   ```sh
   pnpm install
   pnpm verify:match 3ba3bd4781f4b9cd716da697d4ac84d6 --file docs/sample-proof.json
   ```

   Change a digit in that file and it fails.

[What's on Sui](#whats-on-sui) · [The story](#the-story) · [The hub](#the-hub) · [3v3 battles](#3v3-battles) ·
[The Royale](#the-royale) · [The island](#the-island) · [Phones and controllers](#phones-and-controllers) ·
[Signing in](#signing-in) · [Our previous game](#what-we-did-with-our-previous-game) · [Run it](#run-it) ·
[Controls](#controls) · [How it is built](#how-it-is-built) · [Tests](#tests) · [Limits](#what-it-doesnt-do) · [Credits](#credits)

More detail: [the 3v3's rules](docs/BATTLES.md) · [the Royale](docs/ROYALE.md) ·
[a guide to the island](docs/ISLAND.md) · [how the code works](docs/ARCHITECTURE.md) ·
[accounts](docs/accounts.md)

## What's on Sui

Players never pay, and never need a wallet or a coin. If Sui is down, all three games still work.

| | Network | Where it's up to | Code |
| --- | --- | --- | --- |
| **Passkey accounts** | Any: a passkey is a Sui address, checked by our server | Live | [`server/accounts`](apps/web/src/server/accounts) |
| **Proof of play** | Testnet: [package](https://suiscan.xyz/testnet/object/0x0fc2ad17a6aa5a89f46e73dae640a3c58a32a72dc6b830425d9e44b7a9c6ed6a), [board](https://suiscan.xyz/testnet/object/0x74dfc7d8164290ef836638b28782ebf0275f16cd132e8e5592ecd15fecb5a96b), [a recorded win](https://suiscan.xyz/testnet/tx/6BvuojqGGbnD3zsFW8riyMh9hNFxoCZg6eUmeEtMMuCb) | Live | [`contracts/lofi_proof`](contracts/lofi_proof), [`server/proof`](apps/web/src/server/proof) |
| **Storm Calls**, on DeepBook Predict | Mainnet, read only | Live, for points | [`server/calls`](apps/web/src/server/calls) |
| **The Miner**, for holders of Hashi's Bitcoin | Mainnet, read only | Live | [`server/bitcoin/holdings.ts`](apps/web/src/server/bitcoin/holdings.ts) |
| **The Thaw**, a Hashi deposit | Testnet and Bitcoin's signet | Live up to deposits, with test money | [`game/thaw`](apps/web/src/game/thaw) |
| **The second lock**, a post-quantum key | Sui's ML-DSA-65 signatures, checked by our server | Live, for players who choose it | [`signatures.ts`](apps/web/src/server/accounts/signatures.ts) |

### Proof of play

A leaderboard usually asks you to trust it. Here the server plays each ranked match again, then writes what it found on
a public board on Sui, with fingerprints of the setup and of everything the player pressed. The contract has no way to
change a record. Open a match's page, press "Check it yourself", and your own browser plays it again.
A first ranked win also earns passkey players a badge that can't be sold or sent. [How it works, and what it can't prove](docs/PROOF.md).

![A Royale match's proof page, with all four checks passed](docs/proof.jpg)

### Storm Calls

Will Bitcoin settle above the line? The lines, the odds and the settlements are DeepBook Predict's own, read live from
Sui mainnet. You get 20 calls a day, and a right one pays more the less likely it was. It's for points on its own board:
no orders, no money and nothing to win.

![The hub, with Storm Calls showing a live Bitcoin market under the three games](docs/storm-calls.jpg)

### The second lock

A quantum computer could one day forge the kind of signature a passkey makes. So a passkey player can add a second lock:
an ML-DSA-65 key (FIPS 204), a kind quantum computers aren't known to break. Signing in then takes both, still in one step.
The key is wrapped with a secret only the passkey can give, and our server keeps the wrapped copy without being able to open it.
[How it works](docs/accounts.md#the-second-lock).

### The Miner and the Thaw

Link a Sui wallet that holds Hashi's Bitcoin, in any amount, and Lofi can wear gold fur and a miner's lamp in all three
games. It changes how he looks and not how he plays: a test shows the match comes out the same either way.
[The Thaw](https://www.playblastoff.fun/thaw) follows a Hashi deposit from Bitcoin's test network to Sui's. The browser and our server
each work out the deposit address, and the page hides it if they disagree.

![Lofi as the Miner, in gold fur and a lamp, with his crew](docs/miner.jpg)

## The story

Lofi fell asleep in the Himalayas and the ice closed over him. Ten thousand winters later it cracks
open, and he wakes up on an island he doesn't know. The beacon is dark. His family is scattered from
the cove to the lighthouse. And the ice let other things go too.

Find the others, light the beacons, and work out what the last signal was trying to say.

![The front page, with Lofi and his crew in the snow](docs/home.jpg)

## The hub

"Start playing" on the front page brings you here, and so does leaving any of the games.

![The hub: the three games side by side, and the leaderboard](docs/hub.jpg)

**Pick a game.** The island, a 3v3 or the Royale. Each card keeps count of how you've done.

**Climb the leaderboard.** There are two boards, one for the Royale and one for the 3v3. Both go by wins,
then knockouts. Sign in to be on them. You're "Yeti" and four letters
until you choose a name, and your real name and email are never shown. (The players in the picture are
made up.)

Your browser never reports a score. It sends the server what you pressed, the server plays the whole match
again on the same engine, and only what it finds is counted. What that does and doesn't stop is written down in [docs/accounts.md](docs/accounts.md#the-leaderboard).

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

## The Royale

![Lofi and his crew with snow guns, by the rocket](docs/royale.jpg)

Twenty yetis, one island, five guns that shoot snow. You play one and the computer plays the other
nineteen. The last one standing wins.

![Choosing where to land](docs/royale-map.jpg)

**Pick your landing.** Tap the map, or steer on the way down. Dive headfirst to get there sooner, and
spread your arms to go further.

| | |
| --- | --- |
| ![Lofi diving headfirst](docs/royale-dive.jpg) | ![Lofi firing a Frostline](docs/royale-snow.jpg) |
| **Fall.** Lean into it. You slow up by yourself just above the snow. | **Shoot snow.** Every round really flies: it takes time to get there, drops on the way, then bursts and sticks. |
| ![Aiming over Lofi's shoulder](docs/royale-aim.jpg) | ![Through the Icicle's scope](docs/royale-scope.jpg) |
| **Aim simply.** Hold one button to aim and another to fire. What's under the crosshair is what you hit, drop included. | **Reach further.** The Icicle has a scope. The Avalanche is for up close. |
| ![Driving through the trees](docs/royale-car.jpg) | ![The blizzard closing in](docs/royale-blizzard.jpg) |
| **Take a car.** There are five kinds, and they stop snow. | **Keep moving.** A blizzard closes in, and the island gets smaller. |

![You won, after outlasting all nineteen](docs/royale-won.jpg)

The guns, the match and the code behind them are in [docs/ROYALE.md](docs/ROYALE.md).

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
| ![The Royale on a phone](docs/phone-royale.jpg) | ![The hub on a phone](docs/phone-hub.jpg) |

Hold the phone sideways and play with two thumbs. The game checks what the device can draw and picks
low, medium or high graphics; you can change it in the pause menu. PlayStation, Xbox and Switch
controllers work too, with rumble where the browser allows it.

## Signing in

You can play everything without it. Sign in with a **passkey** or with **Google** and your island and your
records follow you to your other devices, and you're on the leaderboard. A passkey is also a Sui address: your device signs a short
message, and the server checks that signature by itself. There's no wallet to set up and nothing to pay.

How it works is in [docs/accounts.md](docs/accounts.md).

## What we did with our previous game

We built Blastoff, a crew battler on Sui, between September and November 2026, at this same address. From
our own dashboard on 20 November 2026, with bots left out:

| Players | Battles started | 3v3 battles | Royale drops | Accounts | Visits |
| --- | --- | --- | --- | --- | --- |
| **731** | **2,810** | **1,092** | **758** | **338** | **3,260** |

Its eight Move packages, with about 2,300 Move tests behind them, are still on Sui mainnet. What it taught us
shaped this game: play first and sign in later, rivals you can beat, scores nobody can fake, and nothing to
buy. The contracts, the lessons and what we carried over are in [docs/PREVIOUS-GAME.md](docs/PREVIOUS-GAME.md).

## Run it

You need [Node](https://nodejs.org) 22 or newer and [pnpm](https://pnpm.io) 10.

```sh
git clone https://github.com/71Labs/blastoff-lofi-edition.git
cd blastoff-lofi-edition
pnpm install
pnpm dev        # http://localhost:3000
```

`pnpm dev:lan` also serves it to a phone on the same network. `pnpm build` then `pnpm start` runs the
production version. Neither needs any settings: sign-in uses memory until you give it a store
(`apps/web/.env.example`).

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

In the Royale: WASD to move, Shift to sprint (or dive while falling), Space to jump. Left click fires and
right click aims. R reloads, 1 2 3 switch guns, E picks up or gets in. F, C and Q are Fly, Magnet and
Freeze. "Adjust aiming", in the pause menu, sets your turning speed and how much help you get.

## How it is built

- **The engine** (`packages/game-core`) is plain TypeScript with no graphics in it. Positions are
  whole millimetres, time is whole ticks, and chance comes from a seed, so the same presses always
  play out the same way. The tests lean on that: they replay whole battles and the whole island and
  compare the result with a recorded fingerprint. So does the leaderboard, which plays every ranked
  match again before it counts.
- **The game** (`apps/web`) is a Next.js app that draws the engine's state with three.js and
  react-three-fiber, and turns the keyboard, touch or controller into the engine's input. It measures
  the device and picks graphics to suit.
- **The yetis** are written, not modelled by hand. `scripts/yeti/sculpt.py` describes Lofi as a
  mathematical shape. Blender renders it with real fur for the pictures on the site, and the same
  shape is boiled down to one light mesh that the whole crew shares in the game, each with their own
  colours and gear.
- **The guns** are built part by part in `scripts/guns`, then baked down to one small file.
- **The clips** on the front page are filmed in the game itself. `scripts/clips/film.mjs` plays short
  scenes in a real browser and records the canvas; `publish.py` cuts them into loops.
- **The map and the arena's textures** are painted by code too, in `scripts/map` and `scripts/arena`.

There is a longer tour in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

The yeti, clip, map and texture scripts are only needed to change the art: what they make is in the
repo. They use Python 3 with NumPy and Pillow, Blender, FFmpeg, and Chrome through Playwright.

## Where things are

```
apps/web/src/app          pages: the front page, /hub, /play (3v3), /play/royale and /world (the island)
apps/web/src/game
  session, battle, arena  the 3v3: its loop, camera and arena
  open-world              the island: walking, driving, fighting, story, map and HUD
  royale                  the Royale: falling, aiming, snow, its map and HUD
  account                 signing in and keeping progress
  ranked                  recording a ranked match and playing it again
  scene, actors, vfx      the shared scene kit, the yetis and effects
  input, audio, ui        controls, sound, menus, the front page and the hub
apps/web/src/server       accounts, saved progress, the leaderboard and checking ranked matches
packages/game-core/src    the 3v3's engine
  open-world              the engine for walking and driving round a large world
  royale                  the Royale: its island, guns, match and computer players
  campaign                the island itself: terrain, foes, bosses, quests, saves
docs                      the guides and pictures
contracts/lofi_proof      the Move contract behind proof of play
scripts                   how the yetis, guns, clips, map and textures are made
```

## Tests

```sh
pnpm test         # 574 tests for the engine, then 1,104 for the game
pnpm typecheck
cd contracts/lofi_proof && sui move test   # 39 for the contract; needs the Sui CLI
```

The first two need no browser. `.github/workflows/ci.yml` runs the types, both sets of tests and a production build
on every push, each as its own check.

## What it doesn't do

- **You play against the computer.** Nobody else is in your match. The leaderboard is where players meet.
- **A replay proves the result, not the person.** A program that plays well would still count. That's one reason there are no prizes.
- **The island isn't ranked.** Hours of free play can't be replayed.
- **The Thaw is test money, one way.** It follows deposits on Bitcoin's signet and Sui's testnet. Withdrawals aren't built, and we haven't yet sent a whole deposit through our own page.
- **Storm Calls places no orders.** It reads DeepBook Predict's markets and never trades on them. We compared 21 markets in a row with the chain, and every line and settlement matched.
- **Our server is the referee.** The proof shows a recorded match is true. It can't show that no match was left out.
- **The second lock covers signing in with a passkey.** It doesn't cover Google sign-in, and it hasn't been tried on every device. Lose the passkey and the account is gone, which the game says before you turn it on.
- **The proof board is on Sui's testnet**, which has no value and can be wiped.

- **It hasn't been tried on every phone.** We test phone sizes in Chrome, and Safari's engine for the replay.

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

What came from our previous game and what was made for this one is listed in
[docs/PREVIOUS-GAME.md](docs/PREVIOUS-GAME.md#what-we-carried-over-and-whats-new).

## Licence

The code is under the [MIT licence](LICENSE). The pictures, models, sounds and the Lofi character are
not: see [LICENSE-ART.md](LICENSE-ART.md).
