# DeepBook Predict in the game

**Build it for points first. Real stakes come later, behind a legal sign-off, and never between a player and a game.**

**Status, 31 December 2026:** steps 1 and 2 are built and switched on (`STORM_CALLS=off` turns them off). Steps 3 and 4 are not started and there is no code for them. See [what was checked](#what-was-checked) and what's still open.

DeepBook Predict is live on Sui mainnet: people call whether Bitcoin will be up, down or inside a range, from one minute to an hour from now. The game can use its live markets today without touching anyone's money. That version, **Storm Calls**, is worth shipping by itself. The version with real stakes is a betting product, and has to be treated as one.

## What the player gets

A panel in the hub called Storm Calls. A storm is coming over the island and it follows Bitcoin.

1. The panel shows a line to beat and a clock, for the next minute or the next five-minute mark: "Bitcoin above $94,200.00? 4:12"
2. You press **Call up** or **Call down**. That spends one of your 20 calls for the day.
3. When the market settles, the panel says how it went, and your points go up or they don't.
4. A third leaderboard tab, **Calls**, ranks points for the season.

Points can't be bought, sold, sent or swapped, and nothing is paid out for them. That is what keeps steps 1 and 2 a game.

### How points work

Each call stakes 10 points of a daily allowance. A right call pays `10 ÷ the market's own chance` at the moment you called; a wrong one pays nothing. Calling a sure thing earns little and calling a long shot earns a lot, so always picking the favourite is no better than guessing. A call at 0.62 pays 16. A call at 0.25 pays 40. It's rounded to the nearest whole point.

A line can only be called while its chance is inside the band the protocol takes orders in, 0.15 to 0.85 today. Outside it the answer is all but known and there is no real market to take the chance from, so a call pays 12 to 67.

## What we know about the protocol

Checked on 31 December 2026 with `@mysten/deepbook-v3` 3.5.0 and against mainnet itself. "Chain" means we read the protocol's own objects through Sui's public GraphQL and gRPC.

| | | Checked with |
| --- | --- | --- |
| Where | Sui mainnet (chain `35834a8a`). Testnet runs its own, newer deployment | SDK, chain |
| Version | Predict 6: package `0x28d67af320c2d0a31463518780be98e65e734e280492054286ef9075aef6aebb`, and the protocol's version floor is 6 too, so 4 and 5 are retired. Orders are at version 3 | SDK's config, the package's version on chain, `version_watermark` in the `ProtocolConfig` object |
| Execution | Delayed. Instant orders are over | `read.executionMode()` |
| Objects | Registry `0x94327dbc…b4beba`, `ProtocolConfig` `0x5fa6efbe…279580`, pool `0x4d227a1b…3be3b99`, Bitcoin's price feed `0x4c5d2b4c…2e1a20`. The code takes all of them from the SDK's config | SDK, chain |
| Markets | Bitcoin and ETH. One Bitcoin market an expiry, on every minute. The one on a five-minute mark runs for five, except where a longer one ends: the one on the hour ran for sixty | `read.markets()`, and each market's own start time |
| The line | The market's reference price: where the window before it settled, cut to the $0.01 grid. Empty for the first moments | Each market's `reference_tick` |
| Prices and chances | Whole numbers scaled by 1e9. The up chance is the protocol's own `range_price` for (line, ∞] | SDK, chain |
| Settlement | One price, recorded within a couple of seconds of expiry and readable by market ID from then on (tried a month back). Up is over the line; **exactly on the line is down** | `settlement_price` on each market; the SDK's `settledPayout`, which mirrors the contract |
| Fresh prices | The protocol won't price a market on a Pyth or Block Scholes price over 2 seconds old. That happens for a moment about once in a hundred reads | `pricing_config`; 220 reads |
| Entry band | A chance of 0.15 to 0.85 | Each market's own limits, and the template |
| Pool cap | 15,000 USDC | `max_lp_pool_value` |
| Last orders | 15 seconds before expiry | `no_trade_window_ms` |

Not checked, because the points game doesn't need them (step 3 does): the 1 USDC minimum, the 0.02 USDC order fee, builder and referral fees, and sessions. The older package `@mysten/deepbook-predict` and this repo's own skill notes are out of date. We found nothing on sponsored gas, so assume the player pays it.

## How it fits together

The browser never decides a result. It sends a side; the server stamps the time and the market's chance, and reads the settlement itself.

### Files

| File | Job |
| --- | --- |
| `apps/web/src/server/calls/markets.ts` | Reads the open markets and prices from the SDK. Caches for 2 seconds, so a crowd costs one read. `chain.ts` beside it does the reading |
| `apps/web/src/server/calls/calls.ts` | Makes a call, settles it, adds the points. Pure rules, tested without a network |
| `apps/web/src/app/api/calls/route.ts` | `GET` the open market and your calls, `POST` one |
| `apps/web/src/game/ui/hub/StormCalls.tsx` | The panel |
| `apps/web/src/server/leaderboard.ts` | A third board, `calls`, beside the Royale and the 3v3. Like theirs, its scores come only from the server |
| `apps/web/src/server/settings.ts` | Flags, network and countries (groundwork G3) |

### In the store

| Key | Holds |
| --- | --- |
| `calls/<account>/<day>/<0 to 19>` | one of the day's 20 calls: side, line, the chance when called, when, and the result once known |
| `calls-market/<account>/<market>` | that this market has been called. Gone after an hour, when it has long closed |
| `calls-days/<account>`, `calls-won/<account>` | sorted sets: the days with calls, and the points each right call earned |
| `market/<id>` | the settlement, kept once it has been read |

A day is 20 slots that can each be written once, so two requests at once can't make a 21st call. Points are kept by market and summed, so settling a call twice pays it once.

A call settles the next time its player asks, so there's no job to run. If the chain can't be read, the call stays open and says so.

## The steps

### 1. Read the markets

**Built.** Upgrade the SDK, add `markets.ts`, and show the live line and clock in the hub behind a flag.

**Done when** the panel shows the same line, chance and settlement as the DeepBook App for 50 markets in a row, and the hub still loads when Sui can't be reached.

### 2. Storm Calls, for points

**Built.** Calls, settling, points and the board.

**Done when** the rules are tested, a call sent late or twice is refused, and a week with real players shows no way to farm it.

**Stop here** unless people come back for it. There's no reason to take on step 3 for a feature nobody uses.

### 3. Real orders on testnet

A separate page, `/calls/live`, never the hub panel. The player links their own wallet (G2) and signs every order themselves. No sessions yet: a session key can spend the whole balance.

An order is five screens: what you're buying, the most you can lose, the fee, sign, result. "Filled", "refunded" and "we don't know yet" are three different answers.

**Done when** 200 testnet orders have gone through, including refunds, closed tabs and a dropped connection, and every one ended with the right balance on screen.

### 4. Mainnet, if the lawyer says yes

Same page, allowed countries only, with limits. This step has an owner's checklist, below.

## The part that needs a lawyer

I'm not one, and this isn't legal advice. Minute-long up-or-down bets with real money are regulated as gambling or derivatives in many places, and banned for the public in some. One report lists 11 places the DeepBook App can't be used, with only spot trading in the US; I couldn't confirm that list at its source.

Before step 4 the owner needs, in writing:

- what this counts as in each country it would open in, and who needs a licence
- whether taking a builder or referral fee changes that answer
- how age is checked, since the game's look will bring in children
- what the terms and the risk notice must say

The last point is a real problem. A cartoon yeti next to a one-minute bet is what regulators mean by appealing to children. If step 4 happens, it should look like a finance page, sit on its own address and be linked from the account sheet only.

### Limits if it opens

- Off by default. On by country, decided on the server, with a blocked country told plainly why.
- 18 or over, confirmed properly and not by a tick box.
- 10 USDC an order and 50 USDC a day to begin with. The player can lower their limits at once; raising them takes a day.
- "Take a break" for a day, a month or for good.
- No streaks, no countdown sounds, no pop-ups, no "you nearly had it".
- No link between real stakes and anything in the game: no skins, no board, no bonus.

## What could go wrong

| Risk | What we do |
| --- | --- |
| A player calls after they've seen the answer | The server's clock decides, and calls close 20 seconds before expiry |
| The price is stale | A price older than 5 seconds can't be called on, and each call reads its own |
| A player watches a faster price than the chain's | The chance is at most about a second behind. That is a small edge in the last half minute of a line. Watch for it in the first week; nothing hangs on it but a place on a board |
| Points get treated as money | They can't move between accounts, and no prize is given for them |
| Many accounts, one person | Sign-in attempts are limited per network already, and there's nothing to win |
| The protocol changes | The SDK version is pinned, IDs come from its config, and a test replays a recorded run of real markets. A daily live check isn't set up |
| An order's fate is unknown | Never send again by ourselves. Look it up by its record ID |

## Tests

- Rules: payout at each price, the daily allowance, late, repeated and unknown markets, a settlement exactly on the line.
- A recorded day of real markets, replayed, with every result matching the chain's.
- The panel with no network, a slow network and a market that disappears.
- From step 3: every ending of an order against testnet, on a computer and on a phone.

## What was checked

On 31 December 2026, against mainnet:

- **21 markets in a row**, one a minute. What `/api/calls` said was compared with each market's own object, read afterwards from Sui's public GraphQL, which is another service and doesn't go through the SDK. The line matched on 21 of 21 and the settlement on 21 of 21. 20 of them are the test fixture (`game/calls/__tests__/recorded-markets.json`); the other never had a chance inside the band.
- 25 fresh chances read at the same moment through the SDK's own `read.price`: the widest gap was 0.000002.
- A signed-in call in a real browser, from the press to the settlement, on a computer and at two phone sizes, and the hub with the calls API cut off.
- The daily limit and paying once, with calls sent together, against a real Redis 8.

Still open from "done when": the comparison is with the chain, not with the DeepBook App's screen, and is 21 markets, not 50. The week with real players hasn't happened. Neither has a real phone.

## Decisions for the owner

1. Storm Calls is on, listed in `server/settings.ts`. To turn it off, set `STORM_CALLS` to `off` in Vercel and deploy again.
2. Is step 4 something you want to be in business for at all? The points game doesn't need it.
3. Would you take a builder fee? I'd say no until the lawyer has answered.

## Sources

Read on 30 December 2026.

- [DeepBook Predict](https://docs.sui.io/onchain-finance/deepbook/deepbook-predict), its [design](https://docs.sui.io/onchain-finance/deepbook/deepbook-predict/design), [contract information](https://docs.sui.io/onchain-finance/deepbook/deepbook-predict/contract-information/predict) and [SDK](https://docs.sui.io/onchain-finance/deepbook/deepbook-predict-sdk)
- [DeepBook App is live](https://www.sui.io/blog/deepbook-app-is-live-onchain-power-for-serious-traders)
- [The change to delayed execution](https://github.com/MystenLabs/sui-docs/pull/213)
- npm: `@mysten/deepbook-v3` 3.5.0
