/**
 * Makes the battle's heavy pieces one at a time, so mounting the scene isn't one long freeze: the
 * arena's painted textures and merged geometry, and each yeti's body. On the crew screen it works in
 * the idle moments; once a battle is waiting, straight through with a breath after each long piece.
 */
import { useLoader } from "@react-three/fiber";
import { TextureLoader } from "three";
import { characterTemplate } from "../actors/character-clips";
import { useModel } from "../actors/use-model";
import { YETI_URL, yetiScene } from "../actors/yeti";
import { arenaSettings } from "../arena/Arena";
import { DRESSING_STEPS } from "../arena/ArenaDressing";
import { KIT_TEXTURE_URLS, arenaKit } from "../arena/ArenaKit";
import { panoramaPiece } from "../arena/ArenaSky";
import { surroundingsSteps } from "../arena/ArenaSurroundings";
import { KIT_TEXTURES } from "../arena/config";
import { decalAtlas, kitTexture } from "../arena/materials";
import { ARENA_PLACEMENTS } from "../arena/placements";
import { BUILT_MODELS, propGeometry } from "../arena/props-art";
import type { CharacterId, QualityPreset } from "../contracts";
import { useLookStore } from "../look/look-store";

/** Work on the main thread without a breath (ms). */
const STRETCH = 8;

/** Set while a battle waits; `summon` wakes a run that was waiting for an idle moment. */
let waiting = false;
let summon = (): void => {};

const breath = () => new Promise<void>((done) => setTimeout(done, 0));
const idle = () =>
  new Promise<void>((done) => {
    summon = done;
    if (typeof requestIdleCallback === "function") requestIdleCallback(() => done(), { timeout: 1500 });
    else setTimeout(done, 60);
  });

/** What a suspending hook reads, once it's there (they're plain caches underneath). */
async function settled<T>(read: () => T): Promise<T> {
  for (;;) {
    try {
      return read();
    } catch (thrown) {
      if (typeof (thrown as PromiseLike<unknown> | null)?.then !== "function") throw thrown;
      await thrown;
    }
  }
}

async function work(steps: readonly (() => unknown)[]): Promise<void> {
  let since = performance.now();
  for (const step of steps) {
    if (!waiting) await idle();
    else if (performance.now() - since > STRETCH) await breath();
    else await null;
    if (!waiting || performance.now() - since > STRETCH) since = performance.now();
    try {
      await step();
    } catch {
      // Whoever needs the piece makes it again, and says what's wrong.
    }
  }
}

function steps(quality: QualityPreset, crew: readonly CharacterId[]): (() => unknown)[] {
  const settings = arenaSettings(quality);
  const shown = new Set<string>(ARENA_PLACEMENTS.filter((p) => p.tier === "core" || settings.decor === "full").map((p) => p.model));
  const yeti = () => settled(() => useModel(YETI_URL));
  return [
    () => arenaKit(settings.decor),
    ...surroundingsSteps(settings),
    ...DRESSING_STEPS,
    () => panoramaPiece(settings.panorama),
    decalAtlas,
    ...BUILT_MODELS.filter((id) => shown.has(id)).map((id) => () => propGeometry(id)),
    ...KIT_TEXTURES.map((id, i) => async () => kitTexture((await settled(() => useLoader(TextureLoader, KIT_TEXTURE_URLS)))[i]!, id, settings)),
    () => yeti().then(({ scene, animations }) => characterTemplate(scene, animations)),
    ...[...new Set(crew)].map((id) => () => yeti().then(({ scene }) => yetiScene(scene, id, useLookStore.getState().dress))),
  ];
}

/** On the crew screen: whatever there's time for. */
export function prepareAhead(quality: QualityPreset): void {
  void work(steps(quality, []));
}

const runs = new Map<string, Promise<void>>();

/** For a battle that's starting: settles once everything is made. The same promise for the same battle. */
export function prepareBattle(quality: QualityPreset, crew: readonly CharacterId[]): Promise<void> {
  waiting = true;
  summon();
  const key = [quality.tier, quality.textureSize, ...crew].join("|");
  let run = runs.get(key);
  if (!run) runs.set(key, (run = work(steps(quality, crew))));
  return run;
}

/** The battle is over, and the arena has let go of its pieces. */
export function battleLeft(): void {
  waiting = false;
  runs.clear();
}
