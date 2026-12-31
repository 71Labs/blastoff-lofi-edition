# Play BlastOff - Lofi Edition

A fan-made browser game about Lofi the Yeti: a 3v3, a Royale with snow guns, and an open island. Live at playblastoff.fun. It is our entry for the CLAY Hackathon III.

**We don't submit until DeepBook Predict, Hashi and post-quantum readiness are built and really live.** That is the work left, and it's yours if you're the developer joining now. Start at [What's left](#whats-left).

Last updated 30 December 2026. When you finish something, change this file in the same commit.

## Where things stand

Done and live on `main`:

- The three modes, the landing page, and the hub (`/hub`) that leads to them
- Sign-in with a passkey or Google. It's optional, and progress follows the account
- A leaderboard for the Royale and 3v3. The server plays every ranked match again before it counts
- A fresh season (`lofi-s1`): accounts, scores and progress started from zero on 30 December

Built, but not switched on: [proof of play](docs/PROOF.md), a public record of each ranked match on Sui's testnet that anyone can check. It needs `MATCH_PROOFS=on`, its referee let on the board, and testnet gas; the steps are at the end of that page. Don't call it live until those are done.

In progress, with the owner:

- The demo film. Its places for the three new features are empty until those are live and can be filmed

Not checked yet on the live site: a finished Google sign-in, a ranked match from start to finish, a real phone, and a controller on the hub.

## What's left

The three features are built as far as the table says. Each plan has the design, the files to add, the steps, what "done" means for each step, the risks and the sources:

| | Plan | Starts with |
| --- | --- | --- |
| 1 | [Shared groundwork](docs/plans/README.md) | Done: `@mysten/sui` 3.2.0, and `server/settings.ts` for flags |
| 2 | [Post-quantum readiness](docs/plans/post-quantum.md) | Steps 1 and 2 are built. The second lock is off until `SECOND_LOCK` is on, and needs trying on real phones first |
| 3 | [DeepBook Predict](docs/plans/deepbook-predict.md) | Storm Calls, for points only: built and switched on. Real orders: not started |
| 4 | [Hashi](docs/plans/hashi.md) | Step 1 (wallet link, the Miner) is built, and step 2 (the Thaw, test networks only) up to deposits. Both are switched on. No withdrawals yet, and no whole deposit has been made through our page |

After that:

5. Film the three features and put them in the demo film (owner)
6. Upload the film and send the hackathon form (owner)

### Ask the owner first

The plans end with decisions that aren't made yet. Don't settle these yourself:

- Whether real money is ever involved. **Orders with real USDC and mainnet Bitcoin deposits stay off until a lawyer has answered.** The points game and the Bitcoin holder's yeti don't need that
- Anything that runs on mainnet. The owner runs those commands
- How far each feature has to go before it counts as "live" for the hackathon

### Before you trust a number in the plans

They were researched on 30 December from public docs, which disagree in places. Read these from the chain or the SDK before writing code: DeepBook Predict's protocol version, entry prices, pool cap and IDs. Hashi's coin type is settled ([how](docs/plans/hashi.md#the-coin)). `@mysten/hashi` 0.7.6 calls itself "Not production-ready" and stops on mainnet; check whether that has changed.

## Run it

Node 22 or newer, pnpm 10. No settings are needed: a dev server keeps accounts in memory and stands in for Google.

```sh
pnpm install
pnpm dev          # localhost:3000
pnpm typecheck
pnpm test         # 574 engine tests, 1056 game tests
pnpm build
```

Settings for production are named in `apps/web/.env.example`; the values live in Vercel. Ask the owner if you need one.

## Where things are

| Folder | What |
| --- | --- |
| `packages/game-core` | The engine: rules, bots, the island. No drawing, no network, whole numbers |
| `apps/web/src/app` | Pages and API routes |
| `apps/web/src/server` | Accounts, sessions, store, leaderboard, match checking |
| `apps/web/src/game/ranked` | Recording a match and playing it again |
| `apps/web/src/game/account` | Sign-in, records and sync in the browser |
| `apps/web/src/game/ui` | Landing page, hub, crew select, results |
| `apps/web/src/game/{battle,royale,open-world}` | The three modes |
| `scripts` | How the art, maps and clips were made |

Read [docs/accounts.md](docs/accounts.md) before touching sign-in or scores, and [docs/ROYALE.md](docs/ROYALE.md) before the Royale.

## Rules that are easy to break

- **`main` is production.** Merging to it deploys playblastoff.fun. It's protected: work on a branch and open a pull request.
- **This repo is public.** Never put keys, private addresses, people's details or business plans in it, in a commit message or in a pull request.
- **CI can't be relied on yet.** GitHub isn't starting jobs for this organization because of a billing lock, which the owner is clearing. Until then, run typecheck, tests and build yourself before merging.
- **Changed how a match plays? Raise `RULES_VERSION`** (`apps/web/src/game/ranked/rules-version.ts`). A test fails until you do. This includes a new playable yeti with its own numbers.
- **The engine must give the same answer everywhere.** No `Math.random`, `Date`, `sin`, `cos`, `atan2`, `pow` or `hypot` in anything that decides a match. The server replays in Node what someone played in Safari.
- **The browser never reports a score.** Anything ranked is worked out on the server. Storm Calls has to follow this too.
- **Don't change `NAMESPACE`** in `server/store.ts`. It wipes everyone's accounts and scores from view.
- **The Thaw is test networks only.** Its code can't name mainnet, and a test holds that. `/thaw` has its own content policy (`proxy.ts`), so link to it and away from it with a plain `<a>`, not `<Link>`.
- **A game never waits on a chain.** If Sui, DeepBook or Hashi is down, all three modes still work.
- **Never send money to a player's passkey address.** A passkey made on our site only works on our site.
- **Never commit** `.env*`, `.sui/` or `.vercel/`. `next dev` writes `apps/web/AGENTS.md` and `apps/web/CLAUDE.md`; delete those.

## What we say in public

- No prizes: the board is for ranking only.
- It's a fan game, not an official Lofi game.
- No price talk or promised returns. Not "free to play".
- Don't show a feature as live, in the film or the README, until it is.

## How it should look and read

Match the hub: the Gluten and Manrope fonts in the repo, thick ink outlines, snow, ice blue and yellow. Reuse `ui/components` before making anything new. Check a phone upright and sideways. Words are short and plain, in sentence case, and buttons start with a verb.
