# Hashi in the game

**Start with a look for people who already hold Bitcoin on Sui. Add deposits on testnet. Wait for the SDK before touching mainnet.**

**Status, 31 December 2026:** step 1 is built and tested. Step 2 is built up to deposits and works against the live test networks. Both are switched on (`WALLET_LINK=off` and `HASHI_THAW=off` turn them off). Not done: withdrawals, and a whole deposit made through our own page (it takes 1 signet Bitcoin, see below). Step 3 isn't started and has no code.

Hashi lets someone lock native Bitcoin and hold it on Sui as a coin, with no company keeping it for them. The network is announced as live on mainnet, but the published SDK still says it isn't ready for production and refuses to run there. So the plan is built around that: useful now, safe now, and ready to switch on later.

## What the player gets

**The Miner.** Anyone holding Bitcoin on Sui in a wallet they've linked gets a gold-furred yeti with a miner's lamp to play in all three games. It looks different and plays the same. We only read the balance; nothing is locked, spent or moved.

**The Thaw** (later). A page that walks you through bringing your own Bitcoin over, with the wait shown as a block of ice melting: six blocks on Bitcoin, ten more minutes, done. Bitcoin takes about an hour, and a game is a good place to spend it.

## What we know about Hashi

| | |
| --- | --- |
| Status | The Sui Foundation says mainnet is live (19 November 2026) |
| SDK | `@mysten/hashi` 0.7.6. Its README says "Not production-ready" and it stops on mainnet. Testnet works, with Bitcoin's signet |
| Deposit address | One for each Sui address. Made from public data |
| Wait | 6 Bitcoin confirmations, then 10 minutes |
| Smallest amount | Mainnet: 30,000 sats, in or out. **Testnet: 1 whole Bitcoin**, in or out. Hashi can change both, so the page reads them each time |
| Fees | Deposits cost only Bitcoin's own fee, and a little SUI to tell Hashi. Withdrawals pay the miner fee: 29,454 sats at worst on mainnet, 100,000 on testnet |
| Who tells Hashi | The player. Hashi doesn't watch Bitcoin: a Sui transaction has to point it at the deposit. One it hasn't confirmed in a day expires, and can be sent again |
| Cancelling a withdrawal | After an hour |
| Who guards it | A committee that signs together, and a separate guardian. Both must agree |
| Audits | Certora (November 2026), CommonPrefix (October 2026) |

The worst-case fee matters: someone withdrawing the minimum could pay nearly all of it in fees. The page has to say so before they deposit, not after.

### The coin

On Sui mainnet it is

`0xd30fb3f8914efdbeb7b8e85fae1d65dc584b44a1281f66737b92bb9f03a59d06::btc::BTC`

Checked on 31 December 2026, three ways that agree:

1. **Hashi's own repository**, [MystenLabs/hashi](https://github.com/MystenLabs/hashi). `design/docs/reference/networks.mdx` lists that package for mainnet, and `crates/hashi/src/constants.rs` has a constant for it. `packages/hashi/sources/btc/btc.move` names the module `btc` and the coin `BTC`.
2. **The npm package.** `@mysten/hashi` 0.7.6 builds the type as `<package>::btc::BTC`. It has no mainnet address, but the testnet ones in the same table match the ones it ships.
3. **The chain.** Mainnet has that coin: symbol hBTC, 8 decimals, about 1,077 of it in supply. Hashi's mainnet object, `0x8d110642d9b5133bd661cda4873edf135ab6b91ff6918601015880874b950e5d`, is a `Hashi` from the same package.

On testnet the package is `0x5e0b99c31f691742acea5de4ca1bf53c398d5639fed6503a51ffe8035dc68485`.

### Still to check

- Whether 0.7.6's rules match what mainnet runs.
- The big figure seen in announcements is commitments, not deposits. Don't repeat it.

## The rule that shapes everything

**Bitcoin never goes to the address behind a player's game passkey.**

A passkey made on playblastoff.fun only works on playblastoff.fun. If the site went away, or the player deleted it from their phone, any Bitcoin at that address would be gone for good. That's fine for a save game. It isn't fine for money.

So a deposit always goes to a wallet the player already owns and has linked (groundwork G2). The game never holds keys, never holds coins and never signs for anyone.

## How it fits together

### Linking a wallet

1. The player connects a wallet and signs a message naming the site, their account, the time and a one-time number.
2. The server checks the signature and stores the address on the account. One address belongs to one account.
3. Unlinking is one press. The look goes with it.

This is the passkey sign-in we already have (`server/accounts/passkey.ts`) with more kinds of key allowed, so most of the code and its tests carry over. A linked address is never shown to other players.

### Files

| File | Job |
| --- | --- |
| `apps/web/src/server/accounts/wallet.ts` | The link message, the check, link and unlink |
| `apps/web/src/server/bitcoin/holdings.ts` | Does this address hold Bitcoin on Sui? Kept for 10 minutes |
| `apps/web/src/app/api/wallet/route.ts` | Link, unlink, and what the account has earned |
| `apps/web/src/game/look/look-store.ts` | The Miner: a look Lofi wears, on the shared yeti mesh. Not a character, so no rule knows about it and `RULES_VERSION` stays |
| `apps/web/src/game/wallet` | Linking in the browser, and the part of the account sheet that shows it |
| `apps/web/src/server/bitcoin/deposit-address.ts` | The deposit address, written without Hashi's SDK. The browser uses the SDK, and both must agree |
| `apps/web/src/server/bitcoin/{hashi,thaw}.ts` | Hashi and Bitcoin read live, test networks only, and the deposit being followed |
| `apps/web/src/proxy.ts` | The content policy on `/thaw` |
| `apps/web/src/app/thaw/page.tsx` | The deposit page, from step 2 |
| `apps/web/src/game/thaw/machine.ts` | Every state a deposit can be in. No React, no network |

### A deposit, state by state

| State | What the player sees | What moves it on |
| --- | --- | --- |
| Address | The address, a QR code, the smallest amount, the fee to leave | They say they've sent it |
| Looking | "Paste the transaction from your Bitcoin wallet" | A transaction ID that pays that address |
| Telling | "Found it. Now tell Hashi" | Their own Sui wallet sends the request |
| Freezing | 0 to 6 blocks, with a rough time | Six confirmations |
| Handing over | "Now the ten-minute check" | The deposit is approved |
| Thawed | The amount, and where it is | The end |
| Too small | What they sent, and the smallest Hashi takes | Starting again |
| Stuck | What we know, the transaction, who to ask: a network won't answer, Bitcoin dropped it, or Hashi is paused | Checking again |

The page keeps the transaction ID in the browser and on the account, so closing the tab loses nothing. The deposit itself never depends on our page: it's between the player, Bitcoin and Hashi.

## The steps

### 1. The Miner

Groundwork G1 and G2, the balance check, the new yeti.

**Done when** a wallet with a balance gets the look, one without doesn't, moving the coins away takes it back within 10 minutes, and the look changes nothing about how a yeti plays. A test compares its numbers with Lofi's.

### 2. The Thaw, on testnet

The page and every state above, against signet. Labelled as test money everywhere.

**To make a whole deposit** you need 1 signet Bitcoin or more in one go, and that's hard to come by: public faucets give far less.

1. Get 1 signet Bitcoin into a Bitcoin wallet set to signet. Asking Hashi's team is the likeliest way.
2. Set a Sui wallet to testnet and get test SUI for it at faucet.sui.io.
3. On a server with both flags on, sign in, open your account, link that wallet, and open the Thaw.
4. Send the coins to the address shown, paste the transaction ID, press "Tell Hashi" and say yes in the wallet.
5. Wait for six blocks and ten minutes. Close the tab in the middle: it should come back where it was.

**Done when** 20 deposits and 10 withdrawals have gone through, including one that was too small, one with the tab closed for a day and one cancelled withdrawal.

### 3. Mainnet deposits

**Doesn't start until all four are true:**

- the SDK runs on mainnet and has dropped "Not production-ready"
- we've read the audit reports ourselves, not the summaries
- a lawyer has said that showing this page is fine where we show it
- the owner has sent their own Bitcoin through it, in and out

It opens to a small group first. The page suggests a small first deposit.

## What could go wrong

| Risk | What we do |
| --- | --- |
| Someone swaps the address on the page | Work it out in the browser and on the server, and show it only if both agree. A strict content policy on `/thaw`, with no third-party scripts |
| The player sends less than the minimum | Say it beside the address, inside the QR step, and again before they confirm |
| The player sends from an exchange that batches | Ask for the transaction, then find the output that pays the address |
| Looking up an address tells a third party who's asking | Pasting the transaction is the default. Looking it up is a choice, and goes through our server |
| Hashi stops or is attacked | A flag turns the page off within a minute. Withdrawal help stays up |
| Players think we hold their Bitcoin | Say who does, in one sentence, on the first screen |
| The Miner turns into "pay to play" | It never changes how a yeti plays, and there's no minimum balance to chase |

We don't promise a return, suggest an amount, swap coins or add a fee.

## Tests

- The machine: every state, every way out, and a restart in each.
- The link: wrong site, old message, used twice, another account's address, every kind of key.
- The address worked out twice, compared across 1,000 random Sui addresses.
- On a phone: reading the QR code from another screen, and copying the address.

## Decisions for the owner

1. The Miner for anyone who holds any amount: yes or no? I'd say yes.
2. Should other Bitcoin coins on Sui count too, or only Hashi's? I'd start with Hashi's.
3. Who answers when someone's deposit is stuck? Step 3 needs a named person.

## Sources

Read on 30 December 2026.

- [Hashi mainnet is live](https://www.sui.io/blog/hashi-mainnet-is-live) and [Hashi](https://www.sui.io/hashi)
- [Hashi's design documents](https://mystenlabs.github.io/hashi/design/): deposits, withdrawals, fees, networks
- npm: `@mysten/hashi` 0.7.6, its README and peer requirement (`@mysten/sui` ^3.0.0)
