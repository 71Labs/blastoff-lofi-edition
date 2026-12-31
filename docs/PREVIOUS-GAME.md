# What we did with our previous game

Play BlastOff - Lofi Edition isn't our first game on Sui. The same team built **Blastoff**, a crew battler about racing to fuel a rocket, between 25 September and 23 November 2026. It ran at the same address, playblastoff.fun. We rebuilt it from there into the game in this repo.

## The numbers

From our own dashboard, read on **20 November 2026**. It counted from late October. A visit only counted after a real tap, key press or scroll and a bot check.

| | |
| --- | --- |
| Players: different devices that opened the game and used it | **731** |
| Battles started, every mode | **2,810** |
| 3v3 battles | **1,092** |
| Royale drops | **758** |
| Accounts | **338** |
| Visits | **3,260** |

"Started" means started: we didn't count how many were played to the end. The dashboard was private and is gone with the old game, so these are our own figures and you can't check them from outside. The contracts below you can.

Before launch, 720 people applied to join its first list of players.

## What's still on Sui mainnet

Eight Move packages, first published on 20 October 2026, with about 2,300 Move tests behind them. We checked that all eight are still on chain on 31 December 2026.

| Package | What it did | On chain |
| --- | --- | --- |
| `assets` | Characters as objects a player owns | [`0x2c7b…dd1d`](https://suiscan.xyz/mainnet/object/0x2c7ba00bc75f3f5a9340a53e5fd2b2befa68753510ebf23d2b0ec805dae3dd1d) |
| `economy` | Rewards, burns and the treasury's rules | [`0x94bb…4bc5`](https://suiscan.xyz/mainnet/object/0x94bb2ec96ef3570244a7e505fc48fc642523997297993fb6d47f8948b58a4bc5) |
| `agents` | Limits on what an automated player may do and spend | [`0x3793…4799`](https://suiscan.xyz/mainnet/object/0x37930ead1f410aeea4bb934efdd48a1d6249f9814eda4a61dba04e04b8dc4799) |
| `records` | Ranked battles, settled by a verifier | [`0xf853…1c34`](https://suiscan.xyz/mainnet/object/0xf853c5905388889d76b42fbe24ea00d6992305f4d1f807097d14f8161bbd1c34) |
| `commerce` (v2) | The character shop, passes and royalties | [`0x3b75…b767`](https://suiscan.xyz/mainnet/object/0x3b75fd12cf375b2076e603cd0a02710d5ffd838982e9d0e281ca2055b2bab767) |
| `pot` | A shared pot to play an agent against | [`0x964a…9a5d`](https://suiscan.xyz/mainnet/object/0x964a762f30cb509669a22765baecb6c0eff770ce4e772d5071688a0af7089a5d) |
| `rooms` | Matches with a stake held in escrow | [`0x98d2…3703`](https://suiscan.xyz/mainnet/object/0x98d2af8ee71c5d9e5c2a83d27238dedd54685d306598fdf8985b63e1b4e63703) |
| `abilities` (v2) | Fly, Magnet and Freeze charges | [`0x8ece…ec3e`](https://suiscan.xyz/mainnet/object/0x8eceab94446ed818fc31212d79b4f519a84ca0cfabf885cb67103034e09eec3e) |

This game uses none of them. Publishing a package doesn't mean every part of it was opened to players: some never were.

## What it taught us, and what we changed

| What happened | What we did here |
| --- | --- |
| Ranked play needed a sign-in and characters you'd bought. Few people got that far | Everything is open the moment the page loads. Signing in is a choice |
| Early ranked rivals were far too hard: players won 1 of the first 25 | Four rival crews from easy to hard, and tests that hold their win rates in a range |
| Bots filled our first sign-up list, and we had to remove more than a thousand | The server replays each ranked match, and new accounts are limited for each network |
| Players on phones lost the picture when the browser dropped the graphics card | The scene rebuilds itself and the game goes on |
| It had shops, passes, pots and rooms before it had enough reasons to come back | Three ways to play, a story and one leaderboard. Nothing to buy |

## What we carried over, and what's new

**From Blastoff:** the 3v3's rules, the Royale's engine, the base of the open-world engine, and passkey sign-in.

**Made for this one:** the fifteen yetis, sculpted in code, with their fur; the frozen arena; the snowy island with its story, foes, bosses and quests; the five snow guns and how snow flies; the hub; the replayed leaderboard; and all the Sui features in the [README](../README.md).
