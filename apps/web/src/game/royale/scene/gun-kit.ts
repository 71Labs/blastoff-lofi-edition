/**
 * The five snow guns (scripts/guns models, textures and packs them): their parts, where each sits,
 * and one material per gun and rarity. Loaded once and shared by every hand and the floor.
 *
 * Frame, in metres: the muzzle toward +z, up +y, the ejection port on -x. `mag` and `bolt` are made
 * about their own seats; `mid` and `far` are the whole gun in one lighter piece, for further off.
 */
import { Color, Mesh, Vector3, type BufferGeometry, type MeshStandardMaterial, type Object3D } from "three";

export const GUNS_URL = "/models/guns.glb";

export type GunClass = "pistol" | "smg" | "assault" | "shotgun" | "sniper";
/** Index = the weapon class id (game-core WEAPON_CLASSES order). */
export const GUN_CLASSES: readonly GunClass[] = ["pistol", "smg", "assault", "shotgun", "sniper"];

/** What a rarity paints its gun's anodised parts (WEAPON_TIERS order): bare metal, blue, green, gold. */
export const RARITY_PAINT = ["#c9d4de", "#2f8fff", "#1fd6a8", "#ffb21f"] as const;

export interface GunModel {
  cls: GunClass;
  body: BufferGeometry;
  mag: BufferGeometry;
  /** The part that cycles: a bolt handle, a pump, a slide or a charging handle. */
  bolt: BufferGeometry;
  mid: BufferGeometry;
  far: BufferGeometry;
  magSeat: Vector3;
  boltSeat: Vector3;
  /** How far, and which way, the bolt goes back. */
  boltTravel: Vector3;
  /** Where the support hand's palm goes. */
  support: Vector3;
  muzzle: Vector3;
  ejectPort: Vector3;
  ejectDir: Vector3;
}

export interface GunKit {
  models: readonly GunModel[];
  /** By class, then rarity. */
  materials: readonly (readonly MeshStandardMaterial[])[];
}

/** Under the foregrip, on the pump, round the pistol's grip. */
const SUPPORT: Record<GunClass, readonly [number, number, number]> = {
  pistol: [0.022, 0.066, -0.216],
  smg: [0, 0.128, 0.068],
  assault: [0, 0.142, 0.1],
  shotgun: [0, 0.17, 0.1],
  sniper: [0, 0.152, 0.13],
};

type Three = [number, number, number];
interface Spots {
  magSeat: Three;
  boltSeat: Three;
  boltTravel: Three;
  muzzle: Three;
  eject: Three;
  ejectDir: Three;
}

function paint(base: MeshStandardMaterial, color: string, name: string): MeshStandardMaterial {
  const material = base.clone();
  material.name = name;
  material.envMapIntensity = 1.25;
  const rarity = { value: new Color(color) };
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uRarity = rarity;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uRarity;")
      .replace("#include <map_fragment>", "#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(1.0), uRarity * 1.25, clamp((1.0 - sampledDiffuseColor.a) * 2.0, 0.0, 1.0));\ndiffuseColor.a = 1.0;");
  };
  material.customProgramCacheKey = () => "royale-gun";
  return material;
}

const kits = new WeakMap<Object3D, GunKit>();

/** The kit in guns.glb's scene (the same one each time). */
export function gunKit(scene: Object3D): GunKit {
  const held = kits.get(scene);
  if (held) return held;
  const part = (name: string): Mesh => {
    const found = scene.getObjectByName(name);
    if (!(found instanceof Mesh)) throw new Error(`guns.glb has no ${name}`);
    return found;
  };
  const models = GUN_CLASSES.map((cls): GunModel => {
    const body = part(`${cls}-body`);
    const spots = body.userData as unknown as Spots;
    const at = (v: Three) => new Vector3(...v);
    return {
      cls,
      body: body.geometry,
      mag: part(`${cls}-mag`).geometry,
      bolt: part(`${cls}-bolt`).geometry,
      mid: part(`${cls}-mid`).geometry,
      far: part(`${cls}-far`).geometry,
      magSeat: at(spots.magSeat),
      boltSeat: at(spots.boltSeat),
      boltTravel: at(spots.boltTravel),
      support: new Vector3(...SUPPORT[cls]),
      muzzle: at(spots.muzzle),
      ejectPort: at(spots.eject),
      ejectDir: at(spots.ejectDir).normalize(),
    };
  });
  const materials = GUN_CLASSES.map((cls) => RARITY_PAINT.map((color, tier) => paint(part(`${cls}-body`).material as MeshStandardMaterial, color, `gun-${cls}-${tier}`)));
  const kit = { models, materials };
  kits.set(scene, kit);
  return kit;
}
