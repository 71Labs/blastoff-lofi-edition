"use client";

/**
 * The structural kit: seven merged meshes (floor, ramp grip, hazard bands, edge trim, hull
 * walls with columns, vertex-painted railings and fall lip, and the painted floor decals).
 * Static; nothing runs per frame. The floor's team lean, plate variation and contact shade
 * are baked into its vertex colours, so they cost nothing at draw time on any tier.
 */
import { useLoader } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { TextureLoader, type Group, type Texture } from "three";
import { QUALITY_PRESETS, resolveQualityTier, useGameStore } from "../session";
import { KIT_TEXTURES, kitTextureUrl, type ArenaSettings, type KitTextureId } from "./config";
import { KIT_BUCKETS, buildArenaKit, type ArenaKit as KitData, type KitBucket } from "./kit";
import { makeKitMaterials, toBufferGeometry } from "./materials";
import { letGo } from "./pieces";
import { floorContacts } from "./placements";
import { castStill } from "./still-shadows";
import { leaveOutOfMirrors } from "../scene/mirror";

/** Same array identity everywhere: useLoader caches by the whole URL list. */
export const KIT_TEXTURE_URLS: string[] = KIT_TEXTURES.map(kitTextureUrl);

const cachedKits: Partial<Record<ArenaSettings["decor"], KitData>> = {};

/** The decor density the player's quality setting resolves to (what the arena will show). */
function currentDecor(): ArenaSettings["decor"] {
  try {
    const state = useGameStore.getState();
    return QUALITY_PRESETS[resolveQualityTier(state.settings.quality, state.detectedQuality)].decorDensity;
  } catch {
    return "full";
  }
}

/**
 * The kit buffers are pure and layout-derived, so build them once per page and decor
 * density (the floor's contact shade follows the props that tier shows). Callers that
 * only need the structure (slabs, rails, columns) pass no density and get whichever kit
 * is already built, else the one for the current quality setting.
 */
export function arenaKit(decor?: ArenaSettings["decor"]): KitData {
  if (decor === undefined) {
    const built = cachedKits.full ?? cachedKits.minimal;
    if (built) return built;
    decor = currentDecor();
  }
  const kit = cachedKits[decor] ?? buildArenaKit(undefined, { contacts: floorContacts(decor) });
  cachedKits[decor] = kit;
  return kit;
}

/** All of their faces point up: the ice below never sees them. */
const FROM_ABOVE: ReadonlySet<string> = new Set(["kit-floor", "kit-ramp", "kit-hazard", "kit-decal"]);

export function ArenaKit({ settings }: { settings: ArenaSettings }) {
  const loaded = useLoader(TextureLoader, KIT_TEXTURE_URLS);
  const decor = settings.decor;

  const geometries = useMemo(() => {
    const kit = arenaKit(decor);
    const out = {} as Record<KitBucket, ReturnType<typeof toBufferGeometry>>;
    for (const bucket of KIT_BUCKETS) out[bucket] = toBufferGeometry(kit.buckets[bucket]);
    return out;
  }, [decor]);

  const set = useMemo(() => {
    const textures = {} as Record<KitTextureId, Texture>;
    KIT_TEXTURES.forEach((id, i) => {
      textures[id] = loaded[i]!;
    });
    return makeKitMaterials(textures, settings);
  }, [loaded, settings]);

  useEffect(
    () => () => {
      for (const bucket of KIT_BUCKETS) geometries[bucket].dispose();
    },
    [geometries],
  );
  useEffect(
    () => () => {
      for (const bucket of KIT_BUCKETS) set.materials[bucket].dispose();
      for (const texture of set.created) {
        texture.dispose();
        letGo(texture);
      }
    },
    [set],
  );

  const group = useRef<Group>(null);
  useLayoutEffect(() => {
    for (const mesh of group.current!.children) if (FROM_ABOVE.has(mesh.name)) leaveOutOfMirrors(mesh);
  }, []);
  useLayoutEffect(() => (settings.shadows ? castStill(group.current!.children.filter((o) => o.castShadow)) : undefined), [settings.shadows, geometries]);

  return (
    <group ref={group} name="arena-kit">
      {KIT_BUCKETS.map((bucket) => (
        <mesh
          key={bucket}
          name={`kit-${bucket}`}
          geometry={geometries[bucket]}
          material={set.materials[bucket]}
          castShadow={settings.shadows && bucket !== "hazard" && bucket !== "decal"}
          receiveShadow={settings.shadows}
          // The painted decals are the first transparent pass: under the glows (glow.ts),
          // the actors' team rings and every effect.
          renderOrder={bucket === "decal" ? -3 : 0}
          dispose={null}
        />
      ))}
    </group>
  );
}
