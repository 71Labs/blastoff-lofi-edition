/**
 * The yetis. Everyone is one body and a few pieces from its wardrobe (models/yeti.glb, made by
 * scripts/yeti/build.py), painted from a small palette: one mesh and one draw each. Two small
 * textures in the same file, drawn from the full sculpt, are shared by all: the face, and a tile of
 * fur. They stand in the scene's own light, softened as fur softens it (scene/light.ts), and an ink
 * outline comes with the mesh as an inside-out shell that the material pushes out.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Color,
  MeshLambertMaterial,
  NoColorSpace,
  type InterleavedBufferAttribute,
  type Material,
  type Object3D,
  type MeshStandardMaterial,
  type SkinnedMesh,
  type Texture,
  type TypedArray,
} from "three";
import { clone } from "three/examples/jsm/utils/SkeletonUtils.js";
import type { CharacterId } from "../contracts";
import { dressedAs, type Dress, type LookId } from "../look/look-store";
import { asset } from "@/game/asset";

export const YETI_URL = asset("/models/yeti.glb");

type Gear = "crown" | "nubs" | "shock" | "scarf" | "beanie" | "headphones" | "goggles" | "horns" | "cap" | "earmuffs" | "straw-hat" | "belt" | "pack" | "helmet";

interface Look {
  fur: string;
  skin: string;
  /** The gear's two colours. */
  gear: readonly [string, string];
  wears: readonly Gear[];
}

const INK = "#070b1c";
const LOOKS: Record<LookId, Look> = {
  lofi: { fur: "#ffffff", skin: "#7aa7dc", gear: ["#ffffff", "#ffffff"], wears: ["crown"] },
  tashi: { fur: "#8fd3c4", skin: "#2f7f8c", gear: ["#ff6b5b", "#ffd23f"], wears: ["crown", "goggles", "belt"] },
  pema: { fur: "#fff3f8", skin: "#f28fb8", gear: ["#7cc4ff", "#ffffff"], wears: ["crown", "earmuffs", "scarf"] },
  boulder: { fur: "#8894b8", skin: "#4b5a86", gear: ["#2c479c", "#ffd23f"], wears: ["beanie", "belt"] },
  drift: { fur: "#ffd27a", skin: "#b06a3a", gear: ["#ff6b5b", "#fff3d6"], wears: ["straw-hat", "scarf"] },
  shiver: { fur: "#7a68a8", skin: "#a7e0ff", gear: ["#f4f9ff", "#7cc4ff"], wears: ["horns", "crown"] },
  howl: { fur: "#a9744f", skin: "#f0c79a", gear: ["#ffd23f", "#2c479c"], wears: ["crown", "headphones"] },
  momo: { fur: "#fff0d2", skin: "#e89a5b", gear: ["#ff6b5b", "#ffffff"], wears: ["cap", "pack"] },
  static: { fur: "#3a4570", skin: "#7cf0d0", gear: ["#7cf0d0", "#ffd23f"], wears: ["crown", "shock"] },
  juniper: { fur: "#7fc47c", skin: "#2f6b4d", gear: ["#ffd23f", "#ff6b5b"], wears: ["crown", "scarf"] },
  nima: { fur: "#ff9d6e", skin: "#8c3f3a", gear: ["#ffd23f", "#ffffff"], wears: ["crown", "shock", "goggles"] },
  shade: { fur: "#2b3255", skin: "#c9a7ff", gear: ["#c9a7ff", "#7a68a8"], wears: ["beanie", "scarf"] },
  echo: { fur: "#d6e4ff", skin: "#6f8cff", gear: ["#ff6b5b", "#22306b"], wears: ["crown", "headphones"] },
  flint: { fur: "#5f7fd6", skin: "#dfe9ff", gear: ["#dfe5f2", "#ff6b5b"], wears: ["crown", "horns", "belt"] },
  dorje: { fur: "#ffffff", skin: "#ff8a5b", gear: ["#ff6b5b", "#ffd23f"], wears: ["beanie", "scarf"] },
  miner: { fur: "#ffa81c", skin: "#7aa7dc", gear: ["#2c479c", "#fff3b8"], wears: ["helmet"] },
};

/** The outline's width, a share of the distance, so it stays an even line on screen; metres at the least and the most. */
const OUTLINE = "clamp(-mvPosition.z * 0.0026, 0.012, 0.06)";

const mix = (a: string, b: string, t: number): string => `#${new Color(a).lerp(new Color(b), t).getHexString()}`;

/** The face's picture and the tile of fur, from the file's own material: numbers, not colours. */
function skins(source: MeshStandardMaterial): { face: Texture; fur: Texture } {
  const [face, fur] = [source.map!, source.aoMap!];
  face.colorSpace = fur.colorSpace = NoColorSpace;
  face.anisotropy = fur.anisotropy = 4;
  return { face, fur };
}

function paint(id: LookId, look: Look, { face, fur }: { face: Texture; fur: Texture }): MeshLambertMaterial {
  // In the order of the regions in scripts/yeti/build.py.
  const palette = [look.fur, mix(look.fur, "#b9c4e0", 0.35), look.skin, mix(look.skin, INK, 0.45), INK, "#ffffff", ...look.gear];
  const material = new MeshLambertMaterial({ name: `yeti-${id}` });
  material.defines = { FUR: "" };
  const pale = mix(look.fur, "#e6eaf2", 0.55);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, { uPaint: { value: palette.map((c) => new Color(c)) }, uInk: { value: new Color(INK) }, uFace: { value: face }, uFur: { value: fur }, uFurColor: { value: new Color(look.fur) }, uSkin: { value: new Color(look.skin) }, uPale: { value: new Color(pale) } });
    // vPelt: where in the texture, and which one (1 the face, 2 the fur, 0 neither).
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>\nattribute vec2 uv1;\nuniform vec3 uPaint[${palette.length}];\nvarying vec3 vPaint;\nvarying vec3 vPelt;\nvarying float vTip;\nvarying float vInk;`).replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      vPelt = vec3( uv1, uv.y > 0.5 ? 0.0 : uv.y > 0.2 ? 1.0 : uv.x < 0.25 ? 2.0 : 0.0 );
      vTip = uv.y / 0.16;
      vPaint = uPaint[int( uv.x * ${palette.length}.0 )];
      vInk = step( 0.5, uv.y );
      mvPosition.xyz += normalize( vNormal ) * step( 0.5, uv.y ) * ${OUTLINE};
      // The fur's line sits a little behind it: ink round the edge, none between the locks.
      mvPosition.xyz *= 1.0 + step( 0.5, uv.y ) * step( uv.y, 0.9 ) * 0.09 / max( 0.2, -mvPosition.z );
      gl_Position = projectionMatrix * mvPosition;`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uInk;\nvarying vec3 vPaint;\nvarying float vInk;\nuniform sampler2D uFace;\nuniform sampler2D uFur;\nuniform vec3 uFurColor;\nuniform vec3 uSkin;\nuniform vec3 uPale;\nvarying vec3 vPelt;\nvarying float vTip;")
      .replace(
        "#include <clipping_planes_fragment>",
        // The outline is near black whatever falls on it: the sun and the sky by its slope, no shadow or fur to work out.
        `#include <clipping_planes_fragment>
      #if defined( AIR ) && NUM_DIR_LIGHTS > 0
      if ( vInk > 0.5 ) {
        float facing = dot( normalize( vNormal ), directionalLights[0].direction );
        float wrap = clamp( ( facing + 0.55 ) / 1.55, 0.0, 1.0 );
        vec3 light = directionalLights[0].color * ( max( facing, 0.0 ) + max( wrap * wrap - max( facing, 0.0 ), 0.0 ) * 0.7 );
        #if NUM_HEMI_LIGHTS > 0
          light += getHemisphereLightIrradiance( hemisphereLights[0], normalize( vNormal ) );
        #endif
        gl_FragColor = vec4( uInk * RECIPROCAL_PI * light, 1.0 );
        #ifdef USE_FOG
          gl_FragColor.rgb = mix( gl_FragColor.rgb, airColor( vAirRay ), airThick( vAirRay, fogDensity ) );
        #endif
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        return;
      }
      #endif`,
      )
      .replace(
        "#include <map_fragment>",
        `diffuseColor.rgb *= vPaint;
      vec3 pic = texture2D( uFace, vPelt.xy ).rgb;
      float strands = texture2D( uFur, vPelt.xy * 8.0 ).r;
      if ( vPelt.z > 1.5 ) {
        // Locks are shaded at the root and bright at the tip, with fine strands along them.
        float tone = smoothstep( 0.0, 0.8, vTip ) * 0.72 + strands * 0.28;
        diffuseColor.rgb *= mix( vec3( 0.7, 0.78, 0.93 ), vec3( 1.05 ), tone );
      } else if ( vPelt.z > 0.5 ) {
        vec3 bare = mix( mix( uFurColor, uSkin, pic.r ), mix( uPale, vec3( 1.0 ), pic.r ), pic.g );
        diffuseColor.rgb = bare * mix( 1.0, pow( pic.b, mix( 1.5, 0.75, pic.g * ( 1.0 - pic.r ) ) ) * 1.05, max( pic.r, max( pic.g, step( pic.b, 0.3 ) ) ) );
      }`,
      );
  };
  material.customProgramCacheKey = () => "yeti";
  return material;
}

/** An attribute's numbers without the file's padding rules: `size` a vertex. */
function flat(attribute: BufferAttribute | InterleavedBufferAttribute): { array: TypedArray; size: number } {
  return "isInterleavedBufferAttribute" in attribute ? { array: attribute.data.array, size: attribute.data.stride } : { array: attribute.array, size: attribute.itemSize };
}

/** One geometry from several pieces: every piece's faces, then every piece's outline. */
function sew(pieces: readonly SkinnedMesh[]): BufferGeometry {
  const out = new BufferGeometry();
  for (const name of Object.keys(pieces[0]!.geometry.attributes)) {
    const parts = pieces.map((p) => flat(p.geometry.getAttribute(name)));
    const Data = parts[0]!.array.constructor as new (n: number) => TypedArray;
    const all = new Data(parts.reduce((n, p) => n + p.array.length, 0));
    let at = 0;
    for (const p of parts) {
      all.set(p.array, at);
      at += p.array.length;
    }
    out.setAttribute(name, new BufferAttribute(all, parts[0]!.size, pieces[0]!.geometry.getAttribute(name).normalized));
  }
  const index = new Uint16Array(pieces.reduce((n, p) => n + p.geometry.index!.count, 0));
  let at = 0;
  for (const shell of [false, true]) {
    let base = 0;
    for (const p of pieces) {
      const from = p.geometry.index!.array;
      const faces = (p.userData.faces as number) * 3;
      for (let i = shell ? faces : 0; i < (shell ? from.length : faces); i += 1) index[at++] = from[i]! + base;
      base += p.geometry.getAttribute("position").count;
    }
  }
  out.setIndex(new BufferAttribute(index, 1));
  // Where the outline starts: turned inside out, it's all a shadow map needs of the body (bodies.ts).
  out.userData.outline = pieces.reduce((n, p) => n + (p.userData.faces as number) * 3, 0);
  return out;
}

/** How to paint another body like one of these. */
const paints = new WeakMap<Material, () => MeshLambertMaterial>();

/** A yeti's paint for one body alone, or null for any other material. */
export function ownPaint(material: Material): MeshLambertMaterial | null {
  return paints.get(material)?.() ?? null;
}

const dressed = new WeakMap<Object3D, Map<LookId, Object3D>>();

/** A character's model, from the loaded yeti.glb scene: built once, then shared by its clones. `dress` is what you wear as Lofi. */
export function yetiScene(source: Object3D, character: CharacterId, dress: Dress | null = null): Object3D {
  const id = dressedAs(character, dress);
  let all = dressed.get(source);
  if (!all) dressed.set(source, (all = new Map()));
  const made = all.get(id);
  if (made) return made;
  const look = LOOKS[id];
  const scene = clone(source);
  const pieces: SkinnedMesh[] = [];
  scene.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) pieces.push(o as SkinnedMesh);
  });
  const body = pieces.find((p) => p.name === "yeti")!;
  const wears: readonly string[] = look.wears.includes("crown") && !look.wears.includes("horns") && !look.wears.includes("shock") ? [...look.wears, "nubs"] : look.wears;
  const worn = [body, ...pieces.filter((p) => wears.includes(p.name))];
  const geometry = sew(worn);
  for (const p of pieces) if (p !== body) p.removeFromParent();
  body.geometry = geometry;
  const skin = skins(body.material as MeshStandardMaterial);
  const material = paint(id, look, skin);
  paints.set(material, () => paint(id, look, skin));
  body.material = material;
  all.set(id, scene);
  return scene;
}
