# Accounts

Signing in is optional. Signed out, the game keeps your progress in your browser. Signed in, it follows you: the island's save, your match records and your name.

## Signing in

There are two ways, and both end in the same session: `bo_account`, a signed, HttpOnly, SameSite=Lax cookie that lasts 30 days and holds an account id and nothing else.

**Passkey.** Your passkey is a Sui address. The server writes a short message (the site, a nonce, the time, and an HMAC of them), your device signs it as a Sui personal message, and the server checks the signature by itself. Each message works once, for five minutes, on this site only. No wallet, no transaction, no network.

A browser shows a passkey's public key only when it's made. Later, a signature narrows it to a few, so the server keeps a registry of credential ID to public key (`GET /api/passkey/:credentialId`). The browser trusts an entry only if its own fresh signature recovers to that key. With no entry it asks for a second signature.

Making a passkey takes two prompts: one to create it, one to sign in with it.

**Google.** OpenID Connect with the authorization code flow, PKCE, a state and a nonce. The ID token's signature is checked against Google's published keys, then its issuer, audience, times, nonce and verified email. We keep the Google id, email, name and picture address. We don't keep or use an access token.

A passkey account and a Google account are separate; there is no linking yet.

## Progress

The browser sends what changed when you arrive, every 45 seconds while something is new, and when you leave the page (`apps/web/src/game/account`). `PUT /api/progress` folds it in (`apps/web/src/server/progress.ts`):

- **The island** is one save, taken whole. Of two, the one further along stays: chapters cleared, then quests, camps, things found, time played. As far along as each other, the newer one stays. **Restart chapter** replaces the account's save only from a device that was up to date, and the old one is set aside in `islandBefore`.
- **Records** are sums. A device sends each batch of matches with an id, so one sent twice counts once.

A save that arrives while you're on the island isn't put under you: it waits until you're back on the hub. Progress is what the browser says it is, so only its owner sees it.

## The leaderboard

The hub shows the top twenty of two boards (`GET /api/leaderboard`, `apps/web/src/server/leaderboard.ts`): the Royale and the 3v3, by wins, then knockouts. `GET /api/leaderboard/me` says where you are on each. The island isn't ranked: hours of free play can't be checked the way a match can. Its progress stays your own.

**Every score is checked.** The browser never says how a match went (`apps/web/src/server/matches.ts`, `apps/web/src/game/ranked`):

1. Signed in, the game asks for a ticket before a match (`POST /api/matches/ticket`). It holds the match's seed, whose it is and when, signed by the server.
2. While you play, the game writes down what you press each tick, up to about 100 KB for a long match.
3. Afterwards it sends the ticket and that log (`POST /api/matches`). The server plays the match again from them and counts what it finds. The engine works in whole numbers, so Chrome, Safari and the server get the same match.

A ticket counts once, within a day, and no sooner than the match takes to play. An account can't have played for longer than it has existed. A match that can't be sent waits in the browser and goes later. Signed out, or with no ticket, a match isn't ranked; it still counts in your own record.

**What that doesn't prove.** The inputs earn the result, but the server can't tell a person from a program that plays well. Bear that in mind before a prize ever hangs on a board.

**When you change the rules.** Anything that changes how a match plays needs `RULES_VERSION` raised (`game/ranked/rules-version.ts`), or matches started before a release are checked against the rules after it. `game/ranked/__tests__/replay.test.mts` fails until you do.

**Your name.** Until you choose one, you're "Yeti" and four letters of your random account id. The name Google gave us, your email and your passkey's address are never shown.

Everyone gets the same answer, kept for 30 seconds by Vercel's edge and by each server.

## Seasons

Everything in the store is under one prefix, `NAMESPACE` in `apps/web/src/server/store.ts`. It is `lofi-s1` now. Changing it starts everyone afresh: new accounts, empty boards, no progress. The season before stays where it was, untouched. The keys the browser keeps its own copy under (`lofi.records.s1`, `lofi.account.sync.s1` and the island's `…:s1`) change with it, or old progress would come straight back at the first sign-in.

## In the store

Redis over Upstash's REST API, every key under the season's prefix, `lofi-s1/`. Vercel previews use `preview-lofi-s1/`.

| Key | Holds |
| --- | --- |
| `accounts/<id>` | the account |
| `accounts/by-google/<google id>` | which account a Google user is |
| `accounts/by-passkey/<address>` | which account a passkey is |
| `passkeys/<sha256 of the credential ID>` | the passkey's public key |
| `progress/<id>` | the island, records, what counts on the boards, the save before a restart |
| `verified/<mode>` | a sorted set of account ids and their checked scores |
| `match-used/<ticket>` | a match that has been counted, for a day |
| `passkey-used/…`, `progress-lock/…`, `rate/…` | short-lived: used messages, one save at a time, rate limits (by keyed hash, never an address) |

## Running it

`apps/web/.env.example` lists the settings. A dev server needs none: it keeps accounts in memory until it stops, even when an `.env` file names the real store. With no `GOOGLE_CLIENT_ID` it signs in a stand-in Google account.

In production, sign-in is off without `ACCOUNT_SESSION_SECRET` (32 characters or more), `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Each domain the site answers on needs `https://<domain>/api/account/google/callback` in the Google client's redirect URIs. A passkey belongs to the domain it was made on.
