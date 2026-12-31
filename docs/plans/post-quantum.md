# Post-quantum readiness

**The traffic is already protected. The keys aren't yet: passkeys and wallets use signatures a large quantum computer could forge. First make keys easy to change, then give players a second lock.**

**Status, 31 December 2026:** steps 1 and 2 are built, tested and switched on (`SECOND_LOCK=off` turns the second lock off). Not tried yet on real phones. How it works now is in [accounts.md](../accounts.md#the-second-lock). Steps 3 and 4 aren't started.

Two different things break when quantum computers get big enough. Secrets sent today could be recorded now and read later, so that needs fixing early. Signatures can only be forged once the machine exists, so there's time, but moving keys takes a while.

## Where the game stands

Measured or read in the code on 30 December 2026.

| What | Uses | Holds up? |
| --- | --- | --- |
| Browser to site | TLS 1.3 with X25519MLKEM768 | Yes. Measured on playblastoff.fun, last on 31 December 2026 |
| Session cookie | HMAC-SHA256, 32 characters or more of secret | Yes |
| Sign-in challenges, rate limits | HMAC-SHA256 | Yes |
| Google sign-in code | PKCE with SHA-256 | Yes |
| Google's ID token | RSA signature | No. Google's to fix; each one lasts minutes |
| The site's certificate | Classical signature | No. The certificate authorities' to fix |
| Passkeys | ECDSA on P-256 | **No** |
| Site to its database | TLS; which key exchange is unknown | To check |
| Build packages | SHA-512 in the lockfile | Yes |

One finding of our own: `GET /api/passkey/:credentialId` gave out a passkey's public key. That's harmless today. A quantum computer would need exactly that to forge the passkey, so step 1 changed it to a fingerprint.

## What Sui offers now

- **ML-DSA-65 accounts** work on mainnet since 9 December 2026. ML-DSA is the US standard for signatures that quantum computers aren't known to break.
- **Address aliases** let an address you already have be signed for by a new key. Up to 8 for each address. The address is only quantum-safe once every old key is taken off it.
- **Mixed multisig** can ask for a classical signature and a post-quantum one together.
- Coming: zkLogin and Slush's default in early 2027, then the validators' own signatures.
- Not there: I found no passkey that signs with ML-DSA, on Sui or in browsers.

### What it costs

Tried with `@mysten/sui` 3.2.0 on this Mac:

| | Passkey today | ML-DSA-65 |
| --- | --- | --- |
| Public key | 33 bytes | 1,952 bytes |
| Signature as Sui sends it | a few hundred bytes | 5,262 bytes |
| Signing | the phone does it | 8.3 ms |
| Checking on the server | | 1.5 ms |

That's nothing for a sign-in that happens once a month. It did break one limit of ours: the server refused signatures over 4,096 characters, and one of these is 7,016. Each kind of key now has its own limit.

## The design: two locks, both needed

A player who turns on **the second lock** signs in with their passkey and with an ML-DSA key. Both must be right. If ML-DSA turns out to have a flaw, the passkey still holds; if a quantum computer breaks the passkey, ML-DSA still holds.

They don't see any of this. They press "Use my passkey" once, as now.

### Where the second key lives

1. The browser makes an ML-DSA-65 key from 32 random bytes.
2. The passkey gives a secret only it can give (the WebAuthn PRF extension). HKDF-SHA256 turns that into an AES-256 key.
3. The 32 bytes are encrypted with it and kept with the account. The server can't open them.
4. At sign-in the same passkey prompt gives the same secret, the browser opens the key, signs and forgets it.

PRF works with a hash, not with the curve, so a quantum computer doesn't get in that way. Not every device has it. Where it's missing, the switch isn't offered, and we say why.

### In the code

| File | What |
| --- | --- |
| `server/accounts/signatures.ts` | One checker for each kind of key, picked from a fixed list. Limits per kind |
| `server/accounts/challenges.ts` | The messages keys sign, for signing in and for changing the lock |
| `server/accounts/open-session.ts` | The only place a session is made, and the check that both keys are there |
| `server/accounts/second-lock.ts` | Puts the lock on an account and takes it off |
| `server/accounts/accounts.ts` | `keys: [{ kind, publicKey, addedAtMs }]` and `needs: "passkey" \| "both"` |
| `server/accounts/passkeys.ts` | Answers with a fingerprint of the key, not the key |
| `game/account/passkey.ts` | Asks for the PRF secret with the signature |
| `game/account/second-lock.ts` | Makes, wraps, opens and uses the ML-DSA key |
| `game/account/SecondLock.tsx` | One switch: "Add a second lock" |

An account set to `both` can never be signed in to with one. That check lives in a single function, with a test that tries every other combination.

## The steps

### 1. Be able to change (built)

The list of key kinds, limits for each, keys stored on the account, and the registry's fingerprint. Upgrade the SDK. Nothing looks different.

**Done when** all of today's accounts still sign in, and adding a kind of key means adding one entry and its tests.

### 2. The second lock for players (built, off)

Everything under "The design", off by default. It opens to the team, then to everyone as a choice.

**Done when** it works on the current iPhone, Android, Mac and Windows browsers that have PRF, a lost second key can be recovered (below), and sign-in takes no more than half a second longer.

Measured on 31 December in Chrome on a Mac, with a stand-in passkey device and a local server: about 10 ms longer, or 30 to 50 ms with the processor held back six times. On the live site, add one trip to the server.

**Still to do before it opens to everyone:** try it by hand on a real iPhone, Android phone, Mac and Windows PC, and build Google linking (below).

### 3. The player's own address

A passkey account is a Sui address. Players who keep something there can add the ML-DSA key to it as an alias, and later take the passkey off. That needs a transaction and a little SUI for gas, so it's an advanced choice, not a default.

**Warning on that screen:** once the passkey is off the address, losing the ML-DSA key loses the address.

### 4. Passkeys that are quantum-safe by themselves

When browsers and Sui support them, they become one more entry in the list, and the second lock retires.

## Losing a key

| Lost | What happens |
| --- | --- |
| The passkey | Same as today: a synced passkey comes back with the phone's account. Otherwise the game account is gone, unless Google is linked |
| The second key's wrapped copy, or the passkey's secret | Today the account can't be opened. Once Google can be linked: sign in with it, then make a new one. There's no "email us" route: that would be the weakest lock of all |
| Google | The passkey still works |

Linking Google and a passkey still doesn't exist. Without it, the second lock may make lockouts more likely than theft, so the sheet warns about that before it goes on. Build linking before offering the lock to everyone. A linked Google account must not become a way round `both`: decide that first.

## What we can say

- True after step 1: "Our connections use post-quantum key exchange."
- True after step 2: "You can add a post-quantum lock to your account."
- **Never:** "quantum-proof", "unhackable", or that the game is fully post-quantum while Google sign-in and certificates aren't.

## Tests

- NIST's published ML-DSA-65 test values, so we'd notice a library that changed.
- Every way to get past `both` with one key: missing, repeated, swapped, another account's, an older message.
- A wrapped key changed by one bit doesn't open.
- Old accounts, from before the list of keys, still sign in.
- A weekly check that playblastoff.fun still negotiates X25519MLKEM768:

```sh
openssl s_client -connect www.playblastoff.fun:443 -groups X25519MLKEM768 </dev/null 2>&1 | grep Negotiated
```

## Decisions for the owner

1. Is the second lock a choice for everyone, or only for people with something at their address? I'd offer it to everyone.

## Sources

Read on 30 December 2026.

- [Sui and post-quantum](https://www.sui.io/post-quantum), [signatures on mainnet](https://www.sui.io/blog/post-quantum-signatures-mainnet) and [making Sui quantum-ready](https://www.sui.io/blog/making-sui-quantum-ready)
- [Post-quantum signatures](https://docs.sui.io/develop/transactions/transaction-auth/post-quantum-signatures) and [address aliases](https://docs.sui.io/develop/transactions/transaction-auth/address-aliases) in the Sui docs
- Our own measurements: the TLS check above, and ML-DSA-65 signing with `@mysten/sui` 3.2.0 in Node 24
