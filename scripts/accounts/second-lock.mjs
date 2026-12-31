// The second lock in a real browser: installed Chrome, with a passkey device played over CDP. Makes an
// account, turns the lock on, signs in with both keys, is refused with one, turns it off, and does it
// again with a device that can't hold a lock. Says how much longer signing in takes.
//
//     pnpm --filter @lofi/web exec next dev -p 3243
//     node scripts/accounts/second-lock.mjs [http://localhost:3243] [folder for pictures]
import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";

const site = process.argv[2] ?? "http://localhost:3243";
const pictures = process.argv[3];
const PHONE = { width: 390, height: 844 };
const SIDEWAYS = { width: 844, height: 390 };
const DESKTOP = { width: 1280, height: 860 };
const ROUNDS = 12;

const browser = await chromium.launch({ channel: "chrome" });

/** Another address, so a test this quick doesn't run into the limits. */
const somewhere = () => ({ "x-real-ip": `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join(".")}` });

async function visitor(hasPrf) {
  const context = await browser.newContext({ viewport: DESKTOP, reducedMotion: "reduce" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const device = (prf) =>
    cdp
      .send("WebAuthn.addVirtualAuthenticator", {
        options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: prf },
      })
      .then((added) => added.authenticatorId);
  const authenticator = await device(hasPrf);
  let prompts = 0;
  cdp.on("WebAuthn.credentialAsserted", () => (prompts += 1));
  await context.setExtraHTTPHeaders(somewhere());
  await page.goto(site, { waitUntil: "load" });
  await page.getByRole("button", { name: "Sign in" }).click();
  const sheet = page.getByRole("dialog");
  const me = () => page.evaluate(async () => (await (await fetch("/api/account/me")).json()).account);
  const session = async () => (await context.cookies()).some((cookie) => cookie.name === "bo_account");
  return {
    context, page, cdp, device, authenticator, sheet, me, session, errors,
    prompts: () => prompts,
    lock: sheet.getByRole("switch", { name: "Add a second lock" }),
    fromElsewhere: () => context.setExtraHTTPHeaders(somewhere()),
    async signOut() {
      await sheet.getByRole("button", { name: "Sign out" }).click();
      await sheet.getByRole("button", { name: "Use my passkey" }).waitFor();
    },
    async signIn() {
      await sheet.getByRole("button", { name: "Use my passkey" }).click({ trial: true });
      // Timed in the page itself, from the press to the button that says you're in.
      return page.evaluate(
        () =>
          new Promise((done, fail) => {
            const button = (words) => [...document.querySelectorAll("dialog button")].find((b) => b.textContent.trim() === words);
            const from = performance.now();
            const watch = new MutationObserver(() => {
              if (!button("Sign out")) return;
              watch.disconnect();
              done(performance.now() - from);
            });
            watch.observe(document.body, { childList: true, subtree: true });
            setTimeout(() => fail(new Error(`Not signed in: ${document.querySelector("dialog [role=alert]")?.textContent}`)), 20_000);
            button("Use my passkey").click();
          }),
      );
    },
    async picture(name, size = DESKTOP) {
      if (!pictures) return;
      await page.setViewportSize(size);
      await sheet.getByRole("region", { name: "Second lock" }).or(sheet.getByRole("alert")).last().scrollIntoViewIfNeeded();
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(pictures, `${name}.png`) });
      await page.setViewportSize(DESKTOP);
    },
  };
}

const median = (times) => [...times].sort((a, b) => a - b)[Math.floor(times.length / 2)];
/** `slower`: Chrome's processor held back this many times, for a cheaper phone. */
async function time(player, slower) {
  await player.fromElsewhere();
  await player.cdp.send("Emulation.setCPUThrottlingRate", { rate: slower });
  const times = [];
  for (let round = 0; round < ROUNDS + 2; round += 1) {
    await player.signOut();
    const took = await player.signIn();
    // The first two load code.
    if (round > 1) times.push(took);
  }
  await player.cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  return median(times);
}

{
  const lofi = await visitor(true);
  await lofi.sheet.getByRole("button", { name: "Create a passkey" }).click();
  await lofi.lock.waitFor();
  const { id } = await lofi.me();
  const plain = [await time(lofi, 1), await time(lofi, 6)];
  await lofi.picture("1-off-desktop");

  await lofi.lock.click({ force: true });
  await lofi.sheet.getByText("Before you turn it on").waitFor();
  assert.equal((await lofi.me()).secondLock, false);
  await lofi.picture("2-warning-desktop");
  await lofi.picture("2-warning-phone", PHONE);
  await lofi.picture("2-warning-sideways", SIDEWAYS);
  let before = lofi.prompts();
  await lofi.sheet.getByRole("button", { name: "Turn on lock" }).click();
  await lofi.sheet.getByText("The second lock is on.").waitFor();
  assert.equal(lofi.prompts() - before, 2, "turning it on takes two prompts");
  assert.equal((await lofi.me()).secondLock, true);
  await lofi.picture("3-on-desktop");
  await lofi.picture("3-on-phone", PHONE);
  assert.equal(await lofi.session(), true);
  console.log("ok  turned on, in two prompts, and still signed in");

  await lofi.signOut();
  before = lofi.prompts();
  await lofi.signIn();
  assert.equal(lofi.prompts() - before, 1, "signing in takes one prompt");
  assert.deepEqual([(await lofi.me()).id, (await lofi.me()).secondLock], [id, true]);
  console.log("ok  signed in with both keys, in one prompt, to the same account");
  const locked = [await time(lofi, 1), await time(lofi, 6)];

  // On a new device there's nothing in the browser yet: the registry has to do.
  await lofi.fromElsewhere();
  await lofi.page.evaluate(() => localStorage.clear());
  await lofi.signOut();
  before = lofi.prompts();
  await lofi.signIn();
  assert.equal(lofi.prompts() - before, 1);
  console.log("ok  and in one prompt with nothing kept in the browser");
  await lofi.signOut();

  for (const [what, change] of [
    ["a missing second key", ({ secondSignature: _, ...body }) => body],
    ["a changed second key", (body) => ({ ...body, secondSignature: `${body.secondSignature.slice(0, 200)}${body.secondSignature[200] === "A" ? "B" : "A"}${body.secondSignature.slice(201)}` })],
    ["the passkey twice", (body) => ({ ...body, secondSignature: body.signature })],
  ]) {
    await lofi.page.route("**/api/account/passkey", async (route) => {
      const body = route.request().postDataJSON();
      await route.continue({ postData: JSON.stringify(body.secondSignature ? change(body) : body) });
    });
    await lofi.sheet.getByRole("button", { name: "Use my passkey" }).click();
    await lofi.sheet.getByRole("alert").filter({ hasText: /\S/ }).waitFor();
    assert.equal(await lofi.session(), false, what);
    assert.equal(await lofi.me(), null, what);
    await lofi.page.unroute("**/api/account/passkey");
    console.log(`ok  refused: ${what}`);
  }

  // The same passkey on a device that can't give the secret.
  const { credentials } = await lofi.cdp.send("WebAuthn.getCredentials", { authenticatorId: lofi.authenticator });
  await lofi.cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId: lofi.authenticator, enabled: false });
  await lofi.cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId: lofi.authenticator });
  const bare = await lofi.device(false);
  const { credentialId, isResidentCredential, rpId, privateKey, userHandle, signCount } = credentials[0];
  await lofi.cdp.send("WebAuthn.addCredential", { authenticatorId: bare, credential: { credentialId, isResidentCredential, rpId, privateKey, userHandle, signCount } });
  await lofi.sheet.getByRole("button", { name: "Use my passkey" }).click();
  await lofi.sheet.getByText("it can’t be opened here").waitFor();
  assert.equal(await lofi.session(), false);
  await lofi.picture("4-locked-here-desktop");
  await lofi.picture("4-locked-here-phone", PHONE);
  console.log("ok  a device without the secret is told what to do, and isn't let in");
  assert.deepEqual(lofi.errors, []);
  await lofi.context.close();

  for (const [i, speed] of ["this computer", "a processor 6 times slower"].entries()) {
    console.log(`    signing in on ${speed}, median of ${ROUNDS}: ${plain[i].toFixed(0)} ms with one key, ${locked[i].toFixed(0)} ms with both: ${(locked[i] - plain[i]).toFixed(0)} ms more`);
    assert.ok(locked[i] - plain[i] < 500, "no more than half a second longer");
  }
}

{
  const pema = await visitor(true);
  await pema.sheet.getByRole("button", { name: "Create a passkey" }).click();
  await pema.lock.waitFor();
  await pema.lock.focus();
  await pema.page.keyboard.press("Space");
  await pema.sheet.getByRole("button", { name: "Keep it off" }).click();
  assert.equal((await pema.me()).secondLock, false);
  await pema.lock.click({ force: true });
  await pema.sheet.getByRole("button", { name: "Turn on lock" }).click();
  await pema.sheet.getByText("The second lock is on.").waitFor();
  const before = pema.prompts();
  await pema.lock.click({ force: true });
  await pema.sheet.getByText("The second lock is off.").waitFor();
  assert.equal(pema.prompts() - before, 1, "turning it off takes one prompt");
  assert.equal((await pema.me()).secondLock, false);
  await pema.signOut();
  await pema.signIn();
  assert.equal((await pema.me()).secondLock, false);
  assert.deepEqual(pema.errors, []);
  await pema.context.close();
  console.log("ok  turned off, in one prompt, and one key signs in again");
}

{
  const tashi = await visitor(false);
  await tashi.sheet.getByRole("button", { name: "Create a passkey" }).click();
  await tashi.sheet.getByText("You can’t add a second lock here").waitFor();
  assert.equal(await tashi.lock.count(), 0);
  await tashi.picture("5-not-offered-desktop");
  await tashi.picture("5-not-offered-phone", PHONE);
  // A device we know nothing about: offered, and found out before anything changes.
  await tashi.page.evaluate(() => localStorage.removeItem(`blastoff:passkey:mainnet:${location.hostname}`));
  await tashi.page.reload();
  await tashi.page.getByRole("button", { name: /Open your account/ }).click();
  await tashi.lock.click({ force: true });
  await tashi.sheet.getByRole("button", { name: "Turn on lock" }).click();
  await tashi.sheet.getByRole("alert").filter({ hasText: "can’t hold a second lock" }).waitFor();
  assert.equal((await tashi.me()).secondLock, false);
  await tashi.signOut();
  await tashi.signIn();
  assert.deepEqual(tashi.errors, []);
  await tashi.context.close();
  console.log("ok  a passkey that can't hold a lock isn't offered one, and signs in as before");
}
await browser.close();
