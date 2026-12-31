# What comes next

Three plans, written on 30 December 2026. Each says at the top how far it's got. Each stands alone, but all three begin with the same groundwork.

- [DeepBook Predict](deepbook-predict.md): call where Bitcoin goes in the next minute, for points first
- [Hashi](hashi.md): bring native Bitcoin to Sui from inside the game
- [Post-quantum readiness](post-quantum.md): sign-in and wallets that hold up against a quantum computer

## The shared groundwork

| | What | Needed by |
| --- | --- | --- |
| G1 | `@mysten/sui` 2.33.1 → 3.2.0. Tried in a scratch copy on 30 December: types clean, all 47 account tests pass, no code changes. | All three |
| G2 | Link a Sui wallet to an account, by a signed message. Google accounts have no address, and a passkey made on this site can only ever sign on this site. Built: `server/accounts/wallet.ts`. | DeepBook Predict from step 3, Hashi from step 1 |
| G3 | One settings module for flags, network and allowed countries, read on the server. Everything is off unless it is set. | All three |

## The order to go in

1. Groundwork G1 and G3.
2. Post-quantum step 1, then step 2. They touch no money.
3. DeepBook Predict steps 1 and 2: the points game. It gives players a daily reason to open the hub.
4. G2, then Hashi step 1: a look for people who already hold Bitcoin on Sui.
5. Everything with real money in it, only after a lawyer has said where it can run.
