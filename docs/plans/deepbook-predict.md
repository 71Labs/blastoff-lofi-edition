# DeepBook Predict in the game

**Build it for points first. Real stakes come later, behind a legal sign-off, and never between a player and a game.**

DeepBook Predict is live on Sui mainnet: people call whether Bitcoin will be up, down or inside a range one or five minutes from now. The game can use its live markets today without touching anyone's money. That version, **Storm Calls**, is worth shipping by itself. The version with real stakes is a betting product, and has to be treated as one.

## What the player gets

A panel in the hub called Storm Calls. A storm is coming over the island and it follows Bitcoin.

1. The panel shows a line to beat and a clock: "Bitcoin above 94,200 in 4:12?"
2. You press **Call up** or **Call down**. That spends one of your 20 calls for the day.
3. When the market settles, the storm breaks or clears, and your points go up or they don't.
4. A third leaderboard tab, **Calls**, ranks points for the season.

Points can't be bought, sold, sent or swapped, and nothing is paid out for them. That is what keeps steps 1 and 2 a game.

### How points work

Each call stakes 10 points of a daily allowance. A right call pays `10 ÷ the market's own chance` at the moment you called; a wrong one pays nothing. Calling a sure thing earns little and calling a long shot earns a lot, so always picking the favourite is no better than guessing. A call at 0.62 pays 16. A call at 0.25 pays 40.

## What we know about the protocol

| | |
| --- | --- |
| Where | Sui mainnet and testnet, since 12 September 2026 |
| Markets | Bitcoin only. One-minute and five-minute expiries, up, down or a range |
| Money | USDC. At least 1 USDC of premium, plus a flat 0.02 USDC an order |
| Orders | Queued. They fill about 800 ms later or are refunded. No cancelling. They stop about 16 seconds before expiry |
| Payouts | Settled and paid by the protocol, with no claim to make |
| Builder fee | Allowed, capped at 5 cents a contract. Referral 10%, set when the account is made |
| Sessions | A temporary key can trade for up to 30 days but can't withdraw. It can reach the whole balance |
| SDK | `@mysten/deepbook-v3/predict`, 3.5.0 today. It needs `@mysten/sui` ^3.2.0 |

### Where the sources disagree

These must be read from the chain and the SDK before step 3. Don't copy them from here.

- The protocol version is given as v4, v5 and v6 in different places. Delayed execution took over on 14 October.
- The price band an order may enter at is 0.15–0.75 in one place and 0.15–0.85 in another.
- The pool cap is 15,000 in one place and 20,000 in another.
- The older package `@mysten/deepbook-predict` and the testnet IDs in this repo's own skill notes are out of date.
- I found nothing on sponsored gas, so assume the player pays it.

## How it fits together

The browser never decides a result. It sends a side; the server stamps the time and the market's chance, and reads the settlement itself.

### Files

| File | Job |
| --- | --- |
| `apps/web/src/server/calls/markets.ts` | Reads the open markets and prices from the SDK. Caches for 2 seconds, so a crowd costs one read |
| `apps/web/src/server/calls/calls.ts` | Makes a call, settles it, adds the points. Pure rules, tested without a network |
| `apps/web/src/app/api/calls/route.ts` | `GET` the open market and your calls, `POST` one |
| `apps/web/src/game/ui/hub/StormCalls.tsx` | The panel |
| `apps/web/src/server/leaderboard.ts` | A third board, `calls`, beside the Royale and the 3v3. Like theirs, its scores come only from the server |
| `apps/web/src/server/settings.ts` | Flags, network and countries (groundwork G3) |

### In the store

| Key | Holds |
| --- | --- |
| `calls/<account>/<market>` | side, the chance when called, when, and the result once known. Written once |
| `calls-day/<account>/<day>` | how many of today's 20 are used. Gone after two days |
| `market/<id>` | the settlement, kept once it has been read |

A call settles the next time anyone asks about it, so there's no job to run. If the chain can't be read, the call stays open and says so.

## The steps

### 1. Read the markets

Upgrade the SDK, add `markets.ts`, and show the live line and clock in the hub behind a flag.

**Done when** the panel shows the same line, chance and settlement as the DeepBook App for 50 markets in a row, and the hub still loads when Sui can't be reached.

### 2. Storm Calls, for points

Calls, settling, points and the board.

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
| The price is stale | A price older than 5 seconds closes the panel until it's fresh |
| Points get treated as money | They can't move between accounts, and no prize is given for them |
| Many accounts, one person | Sign-in attempts are limited per network already, and there's nothing to win |
| The protocol changes | The SDK version is pinned, IDs come from its config, and a daily test reads one live market |
| An order's fate is unknown | Never send again by ourselves. Look it up by its record ID |

## Tests

- Rules: payout at each price, the daily allowance, late, repeated and unknown markets, a settlement exactly on the line.
- A recorded day of real markets, replayed, with every result matching the chain's.
- The panel with no network, a slow network and a market that disappears.
- From step 3: every ending of an order against testnet, on a computer and on a phone.

## Decisions for the owner

1. Storm Calls for points: yes or no? I'd say yes.
2. Is step 4 something you want to be in business for at all? The points game doesn't need it.
3. Would you take a builder fee? I'd say no until the lawyer has answered.

## Sources

Read on 30 December 2026.

- [DeepBook Predict](https://docs.sui.io/onchain-finance/deepbook/deepbook-predict), its [design](https://docs.sui.io/onchain-finance/deepbook/deepbook-predict/design), [contract information](https://docs.sui.io/onchain-finance/deepbook/deepbook-predict/contract-information/predict) and [SDK](https://docs.sui.io/onchain-finance/deepbook/deepbook-predict-sdk)
- [DeepBook App is live](https://www.sui.io/blog/deepbook-app-is-live-onchain-power-for-serious-traders)
- [The change to delayed execution](https://github.com/MystenLabs/sui-docs/pull/213)
- npm: `@mysten/deepbook-v3` 3.5.0
