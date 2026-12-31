/** Linking a Sui wallet and what it earns, through the routes, with real signatures of every kind. */
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { MLDSA65Keypair } from "@mysten/sui/keypairs/mldsa65";
import { PasskeyKeypair } from "@mysten/sui/keypairs/passkey";
import { Secp256k1Keypair } from "@mysten/sui/keypairs/secp256k1";
import { Secp256r1Keypair } from "@mysten/sui/keypairs/secp256r1";
import { Secp384r1Keypair } from "@mysten/sui/keypairs/secp384r1";
import { MultiSigPublicKey } from "@mysten/sui/multisig";
import { getZkLoginSignature } from "@mysten/sui/zklogin";
import { DELETE, GET, PATCH, POST } from "@/app/api/wallet/route";
import { POST as CHALLENGE } from "@/app/api/wallet/challenge/route";
import { accountDepsFromEnv, setAccountDeps } from "@/server/accounts/deps";
import { ACCOUNT_COOKIE, signAccountSession } from "@/server/accounts/session";
import { walletChallenge } from "@/server/accounts/wallet";
import { setChain } from "@/server/bitcoin/chain";
import { HBTC_MAINNET } from "@/server/bitcoin/holdings";
import { MemoryStore } from "@/server/store";
import type { WalletAnswer } from "../wallet-api";
import { fakeAuthenticator } from "../../account/__tests__/fake-passkey.mts";
import { ORIGIN, SECRET, cookieHeader, request } from "../../account/__tests__/helpers.mts";

let now = Date.UTC(2026, 11, 31, 12);
let store: MemoryStore;
/** What the chain has: a balance for each address, or "down". */
let balances: Map<string, bigint> | "down";
let asked: string[];
let zkLogin: () => Promise<boolean>;

interface Signer {
  toSuiAddress(): string;
  signPersonalMessage(bytes: Uint8Array): Promise<{ signature: string }>;
}

beforeEach(() => {
  store = new MemoryStore(() => now);
  setAccountDeps({ ...accountDepsFromEnv({}), store, sessionSecret: SECRET, now: () => now });
  balances = new Map();
  asked = [];
  zkLogin = async () => true;
  setChain({
    balance: async (owner, coinType) => {
      asked.push(owner);
      if (balances === "down") throw new Error("down");
      expect(coinType).toBe(HBTC_MAINNET);
      return balances.get(owner) ?? 0n;
    },
    verifyZkLogin: () => zkLogin(),
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  setAccountDeps(null);
  setChain(null);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** An account, signed in. */
async function player(n: number, sub = `sub-${n}`) {
  const id = String(n).repeat(32).slice(0, 32);
  await store.put(`accounts/${id}`, { v: 1, id, provider: "passkey", sub, name: `Player ${n}`, email: null, createdAtMs: now, updatedAtMs: now });
  const cookie = cookieHeader(new Map([[ACCOUNT_COOKIE, signAccountSession(SECRET, id, now)]]));
  const send = (handler: (r: Request) => Promise<Response>, method: string, body?: unknown, headers = {}) => handler(request(method, "/api/wallet", body, { cookie, ...headers }));
  const challenge = async () => ((await (await send(CHALLENGE, "POST")).json()) as { message: string }).message;
  return {
    id,
    send,
    challenge,
    read: async () => (await (await send(GET, "GET")).json()) as WalletAnswer,
    link: async (signer: Signer, message?: string, address = signer.toSuiAddress()) => {
      const text = message ?? (await challenge());
      const { signature } = await signer.signPersonalMessage(new TextEncoder().encode(text));
      return send(POST, "POST", { message: text, signature, address });
    },
  };
}

const wrong = async (response: Response, status: number, code: string) => {
  expect({ status: response.status, code: ((await response.json()) as { error: string }).error }).toEqual({ status, code });
};

describe("linking a wallet", () => {
  const kinds: [string, () => Promise<Signer> | Signer][] = [
    ["Ed25519", () => new Ed25519Keypair()],
    ["Secp256k1", () => new Secp256k1Keypair()],
    ["Secp256r1", () => new Secp256r1Keypair()],
    ["Secp384r1", () => new Secp384r1Keypair()],
    ["ML-DSA-65", () => new MLDSA65Keypair()],
    ["a passkey from another site", () => PasskeyKeypair.getPasskeyInstance(fakeAuthenticator({ rpId: "wallet.example", origin: "https://wallet.example" }))],
    [
      "two of three",
      () => {
        const keys = [new Ed25519Keypair(), new Secp256k1Keypair(), new Secp256r1Keypair()];
        const together = MultiSigPublicKey.fromPublicKeys({ threshold: 2, publicKeys: keys.map((key) => ({ publicKey: key.getPublicKey(), weight: 1 })) });
        return {
          toSuiAddress: () => together.toSuiAddress(),
          signPersonalMessage: async (bytes) => ({ signature: together.combinePartialSignatures(await Promise.all(keys.slice(0, 2).map(async (key) => (await key.signPersonalMessage(bytes)).signature))) }),
        };
      },
    ],
  ];

  it.each(kinds)("works with %s, with no network", async (_, make) => {
    zkLogin = () => Promise.reject(new Error("not asked"));
    const signer = await make();
    const me = await player(1);
    const response = await me.link(signer);
    expect(response.status).toBe(200);
    expect((await me.read()).wallet).toEqual({ address: signer.toSuiAddress() });
  });

  it("asks Sui about a zkLogin wallet, and says so when Sui can't answer", async () => {
    const inner = new Ed25519Keypair();
    const address = `0x${"ab".repeat(32)}`;
    const signer: Signer = {
      toSuiAddress: () => address,
      signPersonalMessage: async (bytes) => ({
        signature: getZkLoginSignature({
          inputs: { proofPoints: { a: ["1", "2", "1"], b: [["1", "2"], ["3", "4"], ["1", "0"]], c: ["1", "2", "1"] }, issBase64Details: { value: "yJpc3MiOiJodHRwczovL2FjY291bnRzLmdvb2dsZS5jb20iLC", indexMod4: 1 }, headerBase64: "eyJhbGciOiJSUzI1NiJ9", addressSeed: "123456789" },
          maxEpoch: "1400",
          userSignature: (await inner.signPersonalMessage(bytes)).signature,
        }),
      }),
    };
    const me = await player(1);
    zkLogin = () => Promise.reject(new Error("down"));
    await wrong(await me.link(signer), 503, "chain_down");
    zkLogin = async () => false;
    await wrong(await me.link(signer), 401, "bad_signature");
    zkLogin = async () => true;
    expect((await me.link(signer)).status).toBe(200);
  });

  it("names the site and the account in what it signs, and says it moves nothing", async () => {
    const me = await player(1);
    const message = await me.challenge();
    expect(message).toContain(`site: ${ORIGIN}`);
    expect(message).toContain(`account: ${me.id}`);
    expect(message).toContain("This moves nothing and costs nothing.");
  });

  it("refuses a message for another site or account, a changed one, and someone else's signature", async () => {
    const signer = new Ed25519Keypair();
    const me = await player(1);
    const other = await player(2);
    await wrong(await me.link(signer, walletChallenge(SECRET, "https://evil.example", me.id, now)), 401, "bad_signature");
    await wrong(await me.link(signer, await other.challenge()), 401, "bad_signature");
    await wrong(await me.link(signer, walletChallenge("another-secret", ORIGIN, me.id, now)), 401, "bad_signature");
    await wrong(await me.link(signer, (await me.challenge()).replace(/issued: \d/, "issued: 9")), 401, "bad_signature");
    // The right signature, claimed for an address that isn't its own.
    await wrong(await me.link(signer, undefined, new Ed25519Keypair().toSuiAddress()), 401, "bad_signature");
    for (const body of [{}, { message: 1, signature: 2, address: 3 }, { message: await me.challenge(), signature: "nonsense", address: signer.toSuiAddress() }]) await wrong(await me.send(POST, "POST", body), 401, "bad_signature");
    expect((await me.read()).wallet).toBeNull();
  });

  it("refuses an old message, one from the future, and one used twice", async () => {
    const signer = new Ed25519Keypair();
    const me = await player(1);
    await wrong(await me.link(signer, walletChallenge(SECRET, ORIGIN, me.id, now - 5 * 60_000 - 1)), 401, "expired");
    await wrong(await me.link(signer, walletChallenge(SECRET, ORIGIN, me.id, now + 61_000)), 401, "expired");
    const message = await me.challenge();
    expect((await me.link(signer, message)).status).toBe(200);
    await wrong(await me.link(signer, message), 401, "expired");
  });

  it("never links the game's own passkey", async () => {
    const passkey = await PasskeyKeypair.getPasskeyInstance(fakeAuthenticator({ rpId: "playblastoff.fun", origin: ORIGIN }));
    await wrong(await (await player(1)).link(passkey), 400, "game_passkey");
    const key = new Ed25519Keypair();
    await wrong(await (await player(2, key.toSuiAddress())).link(key), 400, "game_passkey");
  });

  it("gives an address to one account at a time, even when two ask at once", async () => {
    const signer = new Ed25519Keypair();
    const [a, b] = [await player(1), await player(2)];
    const both = await Promise.all([a.link(signer), b.link(signer)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const [winner, loser] = both[0]!.status === 200 ? [a, b] : [b, a];
    expect((await loser.read()).wallet).toBeNull();
    // Linking it again to the same account is fine; unlinking frees it.
    expect((await winner.link(signer)).status).toBe(200);
    expect(((await (await winner.send(DELETE, "DELETE")).json()) as WalletAnswer).wallet).toBeNull();
    expect((await loser.link(signer)).status).toBe(200);
    // An old owner unlinking again can't take it back.
    await winner.send(DELETE, "DELETE");
    expect((await loser.read()).wallet).toEqual({ address: signer.toSuiAddress() });
  });

  it("frees the old address when you link another", async () => {
    const [first, second] = [new Ed25519Keypair(), new Ed25519Keypair()];
    const [a, b] = [await player(1), await player(2)];
    await a.link(first);
    await a.link(second);
    expect((await a.read()).wallet).toEqual({ address: second.toSuiAddress() });
    expect((await b.link(first)).status).toBe(200);
  });

  it("can be switched off in production, and is only for someone signed in, on our own pages", async () => {
    const me = await player(1);
    await wrong(await GET(request("GET", "/api/wallet")), 401, "signed_out");
    await wrong(await me.send(DELETE, "DELETE", undefined, { origin: "https://evil.example" }), 403, "forbidden");
    await wrong(await me.send(CHALLENGE, "POST", undefined, { origin: "https://evil.example" }), 403, "forbidden");
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("WALLET_LINK", "off");
    for (const [handler, method] of [[GET, "GET"], [POST, "POST"], [PATCH, "PATCH"], [DELETE, "DELETE"], [CHALLENGE, "POST"]] as const) await wrong(await me.send(handler, method), 404, "off");
  });
});

describe("the Miner", () => {
  const holder = new Ed25519Keypair();
  const address = holder.toSuiAddress();
  const linked = async () => {
    const me = await player(1);
    await me.link(holder);
    return me;
  };

  it("is worn by someone with any amount, and not by someone with none", async () => {
    (balances as Map<string, bigint>).set(address, 1n);
    expect(await (await linked()).read()).toMatchObject({ miner: "held", wears: true, wearing: true, checkedAtMs: now });
    const other = await player(2);
    await other.link(new Ed25519Keypair());
    expect(await other.read()).toMatchObject({ miner: "none", wearing: false });
  });

  it("can be taken off and put back, and goes when the wallet does", async () => {
    (balances as Map<string, bigint>).set(address, 5n);
    const me = await linked();
    expect(await (await me.send(PATCH, "PATCH", { wears: false })).json()).toMatchObject({ miner: "held", wears: false, wearing: false });
    expect(await (await me.send(PATCH, "PATCH", { wears: true })).json()).toMatchObject({ wearing: true });
    await wrong(await me.send(PATCH, "PATCH", { wears: "yes" }), 400, "bad_request");
    expect(await (await me.send(DELETE, "DELETE")).json()).toMatchObject({ wallet: null, miner: null, wearing: false });
    await wrong(await me.send(PATCH, "PATCH", { wears: true }), 409, "no_wallet");
  });

  it("is read once every ten minutes, so moving the coins away takes it back within ten", async () => {
    (balances as Map<string, bigint>).set(address, 5n);
    const me = await linked();
    (balances as Map<string, bigint>).set(address, 0n);
    now += 9 * 60_000;
    expect((await me.read()).miner).toBe("held");
    expect(asked).toHaveLength(1);
    now += 60_000;
    expect(await me.read()).toMatchObject({ miner: "none", wearing: false });
    expect(asked).toHaveLength(2);
    // "Check again" doesn't wait.
    (balances as Map<string, bigint>).set(address, 5n);
    expect(await (await me.send(PATCH, "PATCH", { check: true })).json()).toMatchObject({ miner: "held" });
  });

  it("keeps the last answer for ten minutes when Sui is down, then says it doesn't know", async () => {
    (balances as Map<string, bigint>).set(address, 5n);
    const me = await linked();
    const then = now;
    balances = "down";
    now += 9 * 60_000;
    expect(await (await me.send(PATCH, "PATCH", { check: true })).json()).toMatchObject({ miner: "held", checkedAtMs: then });
    now += 60_000;
    expect(await me.read()).toMatchObject({ miner: "unknown", checkedAtMs: null, wears: true, wearing: false });
  });
});
