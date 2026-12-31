# Proof of play

Every ranked match can have a public record on Sui that anyone can check. The game's own Move contract keeps it, and your browser can play the match again to see whether it's true.

**On Sui's testnet:** [the package](https://suiscan.xyz/testnet/object/0x0fc2ad17a6aa5a89f46e73dae640a3c58a32a72dc6b830425d9e44b7a9c6ed6a) and [the board](https://suiscan.xyz/testnet/object/0x74dfc7d8164290ef836638b28782ebf0275f16cd132e8e5592ecd15fecb5a96b). The addresses are in [`contracts/lofi_proof/testnet.json`](../contracts/lofi_proof/testnet.json).

## How it works

1. You finish a ranked match. The server [plays it again](accounts.md#the-leaderboard) from what you pressed, and counts what it finds.
2. Once you've had your answer, the server writes one record on the board: the mode, the seed, the version of the rules, how you did, how long it took, and the sha256 of both the setup and the exact input log.
3. **See the proof**, on the results, opens the match's page. **Check it yourself** does four things in your browser:
   - reads the record straight from Sui, not from us, and compares it with what the page says
   - hashes the setup and compares it
   - hashes what was pressed and compares it
   - plays the match again with the same engine and compares the result

The same check from a terminal:

```sh
pnpm verify:match https://www.playblastoff.fun/proof/<id>
```

It ends with 0 when everything passes, 1 when something fails, and 2 when it couldn't be checked.

To try it without playing, check a match we saved: `pnpm verify:match 3ba3bd4781f4b9cd716da697d4ac84d6 --file docs/sample-proof.json`.

## What it proves, and what it doesn't

It proves that these inputs, with this seed and these rules, earn this result, and that neither the result nor the inputs have changed since they were recorded.

It doesn't prove:

- **Who was playing.** A program that plays well passes too.
- **That nothing was left out.** Our server is the referee. It decides which matches to record, and hands out the seeds.
- **That the board's rules can never change.** The contract has no way to change or remove a record, but whoever holds its upgrade key could publish a new version. That would be public.
- **Anything on mainnet.** This is Sui's test network. It has no value, and it can be wiped.

A match can only be played again by the version of the rules it was played under. When the rules change, older matches still have their record and hashes, and the page says why it can't replay them. The commit from that time still can.

## The contract

[`contracts/lofi_proof`](../contracts/lofi_proof), in Move 2024:

- **`board`** is one shared object. An address on its list of referees can record a match, once: a second record with the same id is refused, and so is anything out of bounds. It keeps each player's totals and emits an event for each match. The admin cap changes the list (eight at most) and pauses recording. It can't touch a record.
- **`badge`** is for a first ranked win. It goes to players who sign in with a passkey, since a passkey is a Sui address. It has `key` without `store` and nothing moves it, so it can't be sent or sold. Its owner can throw it away.

```sh
cd contracts/lofi_proof && sui move test
```

## What's public

The board has a player key: a hash of the account's random id under a name of its own. It's the same for all of a player's matches, and it isn't the account id or the leaderboard's row key.

The match's page shows the player's leaderboard name and nothing else about them.

A badge has to go to an address. So for a passkey player whose win earned one, the transaction shows their passkey's address next to that player key.

## The server's part

`apps/web/src/server/proof`:

- **It never holds up a game.** Recording starts after the answer has gone (Next's `after`). If Sui is down, the match has still counted.
- **The referee's key** is made from `ACCOUNT_SESSION_SECRET` with HKDF, under its own label. There's no new secret. `GET /api/proof/referee` gives its public address and a state: `ready`, `gas` (it has run out), `not-allowed`, `paused` or `unknown`.
- **Many servers at once.** Gas comes from the address's balance rather than a coin, and the only object that changes is the shared board, so there is nothing for two servers to lock.
- **Trying again is safe.** What isn't recorded waits in a queue and goes with later matches, or when someone opens its page. The board refuses repeats, so a match can't be recorded twice.
- **In the store:** `proofs/<id>` and `proof-logs/<id>` for half a year, `proof-queue`, and the short-lived `proof-lock/<id>` and `proof-held`. The record on Sui stays after our copy of the replay has gone, but then there's nothing to play again unless you saved it (`--file`).

## Switching it on

1. Deploy. Proofs are on in production, listed in `server/settings.ts` (`MATCH_PROOFS=off` turns them off). They also need the `ACCOUNT_SESSION_SECRET` that sign-in uses.
2. Let its referee on the board, with the Sui client config that holds the admin cap:
   ```sh
   node scripts/proof/set-referee.mjs --config <client.yaml> --site https://www.playblastoff.fun
   ```
3. Give it testnet gas. A match costs 0.004 to 0.008 SUI:
   ```sh
   node scripts/proof/top-up.mjs --config <client.yaml> --site https://www.playblastoff.fun --sui 0.5
   ```
4. `GET /api/proof/referee` should say `ready`. Play a ranked match and check it.

Changing `ACCOUNT_SESSION_SECRET` makes a new referee: do steps 2 to 4 again, and take the old one off with `--address <old> --remove`.

A dev server has no referee unless `ACCOUNT_SESSION_SECRET` is set to 32 characters or more, so it records nothing by default.
