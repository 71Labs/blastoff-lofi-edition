# Accounts

Signing in is optional. Signed out, the game keeps your progress in your browser. Signed in, it follows you: the island's save, your match records and your name.

## Signing in

There are two ways, and both end in the same session: `bo_account`, a signed, HttpOnly, SameSite=Lax cookie that lasts 30 days and holds an account id and nothing else.

**Passkey.** Your passkey is a Sui address. The server writes a short message (the site, a nonce, the time, and an HMAC of them), your device signs it as a Sui personal message, and the server checks the signature by itself. Each message works once, for five minutes, on this site only. No wallet, no transaction, no network.

A browser shows a passkey's public key only when it's made. Later, a signature narrows it to a few, so the server keeps a registry of credential ID to public key. `GET /api/passkey/:credentialId` answers with a fingerprint of that key (SHA-256), never the key: a quantum computer would need the key to forge the passkey. The browser takes the one of its few that fits. A passkey we don't know gets a fingerprint too, one that fits nothing, so asking doesn't say who has an account. When nothing fits, the browser asks for a second signature.

Making a passkey takes two prompts: one to create it, one to sign in with it.

**Google.** OpenID Connect with the authorization code flow, PKCE, a state and a nonce. The ID token's signature is checked against Google's published keys, then its issuer, audience, times, nonce and verified email. We keep the Google id, email, name and picture address. We don't keep or use an access token.

A passkey account and a Google account are separate; there is no linking yet.

## Keys

An account lists its keys (`keys`) and says what signing in takes (`needs`: "passkey" or "both"). Accounts from before those fields have neither and work the same: `sub` is the passkey's address. Nothing was migrated.

The kinds of key are a fixed list in `apps/web/src/server/accounts/signatures.ts`: a passkey (P-256) and ML-DSA-65. Each has its own checker and size limit, and the route says which kind it expects; what's sent never picks its own checker. A new kind is one entry there and its tests.

**Every session is made in one place**, `openSession` in `open-session.ts`. It asks `requireKeys` whether what was shown is everything the account needs. Half-written fields, or a value it doesn't know, count as needing more. Don't call `signAccountSession` anywhere else; a test fails if you do.

**Change an account with `changeAccount`**, never by writing back a copy you read earlier. That could take off a second lock that went on in between.

## The second lock

A passkey account can add an ML-DSA-65 key, a kind quantum computers aren't known to break. Signing in then takes both signatures. It's a choice each player makes. `SECOND_LOCK=off` switches the feature off, which stops new locks only: accounts that have one still need both keys, and can still take it off.

**Where the key lives.** The browser makes it from 32 random bytes and encrypts those with AES-256-GCM. The key for that comes from HKDF-SHA256 over a secret only the passkey can give (WebAuthn's PRF extension), tied to the account id and the credential ID. The account keeps the encrypted copy, which the server can't open. The secret and the 32 bytes never leave the page.

**Turning it on** takes a session and two prompts:

1. The passkey gives its secret, and the browser makes and wraps the new key.
2. The server writes a message with the action, the account, the site, the time, and a hash of the new key and its wrapped copy. The passkey signs it. The browser opens the wrapped copy again with the secret from this second prompt and signs the same message with what's inside. So a lock that this passkey couldn't open again never goes on.

Sessions opened before that, on any device, end. The one that turned it on carries on.

**Signing in** is still one prompt:

1. The passkey signs the challenge and gives its secret. The browser sends the signature.
2. The server answers 401 `second_key_needed` with the wrapped key. There is no session yet.
3. The browser opens the key, signs the same challenge and sends both signatures. The server checks both.

**Who gets the wrapped key:** only someone who has just signed one of our fresh messages with that account's passkey, once for each message. Without that, an account with a lock answers exactly like one without. Someone who has the passkey, or could forge it, does learn there's a lock; they can't open the copy without the secret.

**Turning it off** takes a session and both keys, in one prompt.

**When it can't work.** Some browsers, devices and password managers don't give the secret. There the switch isn't offered, and the sheet says why. Signing in there to an account that has a lock says to use a device where it worked, or turn it off there first. The player is told this before turning it on, and that losing the passkey loses the account. There's no way round it and no "email us": that would be the weakest lock of all.

**What it doesn't cover.** Google sign-in, the site's certificate, or someone who can change the site's own code or its database.

To check it in a real browser: `node scripts/accounts/second-lock.mjs`, with a dev server on port 3243.

## A linked wallet

A signed-in player can link one Sui wallet they already own (`server/accounts/wallet.ts`, `/api/wallet`, behind `WALLET_LINK`). It proves an address is theirs and does nothing else: no transaction, no permission to spend, no other way to sign in.

It works like the messages above. The server writes one naming the site, the account, a nonce and the time, with an HMAC under its own label; the wallet signs it; it works once, for five minutes, for that account on that site. Every kind of Sui key is checked here with no network, except zkLogin (a wallet opened with Google or the like), which only Sui can check: if Sui doesn't answer, we say so and link nothing.

One address belongs to one account, claimed with a write-once key. Unlinking is one press and frees it. The address goes to its owner only, never to other players. A passkey made on our own site is refused: it can't be used anywhere else, so nothing of worth should go to it.

**The Miner.** If the linked wallet holds any of Hashi's Bitcoin on Sui mainnet, Lofi can wear gold fur and a miner's lamp. The server reads the balance (`server/bitcoin/holdings.ts`), keeps yes or no for ten minutes and never the amount. If Sui can't be read, the last answer stands until it's ten minutes old, and then the sheet says we don't know. It's a look (`game/look/look-store.ts`): no rule, match setup or input log has it, and `look.test.mts` holds that.

**The Thaw** (`/thaw`, behind `HASHI_THAW`, needs `WALLET_LINK` too) follows a test Bitcoin deposit through Hashi. We keep the transaction and the address it's for, and read the rest live. Test networks only: [the plan](plans/hashi.md).

## Progress

The browser sends what changed when you arrive, every 45 seconds while something is new, and when you leave the page (`apps/web/src/game/account`). `PUT /api/progress` folds it in (`apps/web/src/server/progress.ts`):

- **The island** is one save, taken whole. Of two, the one further along stays: chapters cleared, then quests, camps, things found, time played. As far along as each other, the newer one stays. **Restart chapter** replaces the account's save only from a device that was up to date, and the old one is set aside in `islandBefore`.
- **Records** are sums. A device sends each batch of matches with an id, so one sent twice counts once.

A save that arrives while you're on the island isn't put under you: it waits until you're back on the hub. Progress is what the browser says it is, so only its owner sees it.

## The leaderboard

The hub shows the top twenty of two boards (`GET /api/leaderboard`, `apps/web/src/server/leaderboard.ts`): the Royale and the 3v3, by wins, then knockouts. With Storm Calls on there's a third, by points, then right calls. `GET /api/leaderboard/me` says where you are on each. The island isn't ranked: hours of free play can't be checked the way a match can. Its progress stays your own.

**Every score is checked.** The browser never says how a match went (`apps/web/src/server/matches.ts`, `apps/web/src/game/ranked`):

1. Signed in, the game asks for a ticket before a match (`POST /api/matches/ticket`). It holds the match's seed, whose it is and when, signed by the server.
2. While you play, the game writes down what you press each tick, up to about 100 KB for a long match.
3. Afterwards it sends the ticket and that log (`POST /api/matches`). The server plays the match again from them and counts what it finds. The engine works in whole numbers, so Chrome, Safari and the server get the same match.

A ticket counts once, within a day, and no sooner than the match takes to play. An account can't have played for longer than it has existed. A match that can't be sent waits in the browser and goes later. Signed out, or with no ticket, a match isn't ranked; it still counts in your own record.

**What that doesn't prove.** The inputs earn the result, but the server can't tell a person from a program that plays well. Bear that in mind before a prize ever hangs on a board.

**Storm Calls.** The same holds for calls (`apps/web/src/server/calls`, [the plan](plans/deepbook-predict.md)): the browser sends a market and a side, and the server takes the time, reads the chance and reads the settlement from Sui. Points can't be won twice or moved, and nothing is given for them.

**When you change the rules.** Anything that changes how a match plays needs `RULES_VERSION` raised (`game/ranked/rules-version.ts`), or matches started before a release are checked against the rules after it. `game/ranked/__tests__/replay.test.mts` fails until you do.

**Your name.** Until you choose one, you're "Yeti" and four letters of your random account id. The name Google gave us, your email and your passkey's address are never shown.

Everyone gets the same answer, kept for 30 seconds by Vercel's edge and by each server.

## Seasons

Everything in the store is under one prefix, `NAMESPACE` in `apps/web/src/server/store.ts`. It is `lofi-s1` now. Changing it starts everyone afresh: new accounts, empty boards, no progress. The season before stays where it was, untouched. The keys the browser keeps its own copy under (`lofi.records.s1`, `lofi.account.sync.s1` and the island's `…:s1`) change with it, or old progress would come straight back at the first sign-in.

## In the store

Redis over Upstash's REST API, every key under the season's prefix, `lofi-s1/`. Vercel previews use `preview-lofi-s1/`.

| Key | Holds |
| --- | --- |
| `accounts/<id>` | the account, its keys, and the second key's encrypted copy |
| `accounts/by-google/<google id>` | which account a Google user is |
| `accounts/by-passkey/<address>` | which account a passkey is |
| `passkeys/<sha256 of the credential ID>` | the passkey's public key, never given out |
| `progress/<id>` | the island, records, what counts on the boards, the save before a restart |
| `verified/<mode>` | a sorted set of account ids and their checked scores |
| `wallets/<id>` | the account's linked wallet, and whether it wears the Miner |
| `wallets/by-address/<address>` | which account a wallet is linked to |
| `holdings/<address>` | whether it holds Hashi's Bitcoin, for ten minutes |
| `thaw/<id>` | the test deposit an account is following |
| `calls/<id>/<day>/<0 to 19>` | one of a day's Storm Calls, for 90 days |
| `calls-days/<id>`, `calls-won/<id>` | sorted sets: the days with calls, and the points each right call earned |
| `market/<market id>` | what a Bitcoin market settled at, for 90 days |
| `calls-market/<id>/<market id>` | a market already called, for an hour |
| `match-used/<ticket>` | a match that has been counted, for a day |
| `passkey-used/…`, `wallet-used/…`, `progress-lock/…`, `wallet-lock/…`, `rate/…` | short-lived: used messages, one save at a time, rate limits (by keyed hash, never an address) |

## Running it

`apps/web/.env.example` lists the settings. A dev server needs none: it keeps accounts in memory until it stops, even when an `.env` file names the real store. With no `GOOGLE_CLIENT_ID` it signs in a stand-in Google account.

In production, sign-in is off without `ACCOUNT_SESSION_SECRET` (32 characters or more), `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Each domain the site answers on needs `https://<domain>/api/account/google/callback` in the Google client's redirect URIs. A passkey belongs to the domain it was made on.
