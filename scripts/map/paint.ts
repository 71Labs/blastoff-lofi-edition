/**
 * The island's map, painted top-down from the world itself, north up: the ground in the game's own
 * colours, shaded from the north-west with a faint contour every 10 m; the sea by depth with foam
 * at the coast; the game's own trees; roads, piers and roofs at their real sizes; the districts' names.
 */
import type { campaign } from "@lofi/game-core";
import { mapBounds } from "../../apps/web/src/game/open-world/map-art";
import { scatterPlants, type Plant } from "../../apps/web/src/game/open-world/foliage-scatter";
import { buildSurface } from "../../apps/web/src/game/open-world/terrain-surface";

/** What the painter reads: a chapter, or the Royale's island in a chapter's shapes (with its own plants). */
type Chapter = Pick<campaign.ChapterWorld, "world" | "roads" | "coast" | "piers" | "structures">;
type Make = (w: number, h: number) => HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** The sea: shallows to deep (sRGB), and the foam at the coast. */
const SHALLOW = [142, 205, 245] as const;
const MID = [84, 140, 214] as const;
const DEEP = [44, 71, 156] as const;
const FOAM = [244, 249, 255] as const;

/** Roof colours by kind (the plain blocks by theirs); containers by their paint. */
const ROOF: Readonly<Record<string, string>> = {
  rock: "#8b9cc6",
  "sea-stack": "#7486b4",
  wall: "#a9b6d6",
  barrier: "#ffd23f",
  "gate-pillar": "#4b5a86",
  "gate-beam": "#4b5a86",
  wreck: "#5f6f9c",
  debris: "#7a88b0",
  crane: "#ffd23f",
  "crane-boom": "#ffd23f",
  "relay-mast": "#8894b8",
  antenna: "#8894b8",
  lighthouse: "#ffffff",
  "pump-shed": "#7aa7dc",
  "fuel-pump": "#ff6b5b",
  containers: "#ff6b5b",
};
const CONTAINER_PAINT = ["#ff6b5b", "#5f7fd6", "#ffd23f", "#4fc3ae", "#a9b6d6"];
/** Flat surfaces (game-core DECALS): no shadow, no ridge; the asphalt ones dark. */
const SURFACES = new Set(["plaza", "launch-pad", "runway", "helipad", "apron"]);
const ASPHALT_SURFACE = "#5a678f";
/** A barrier this tall and long (mm) is a chain-link fence: a line, not a roof. */
const fenceLike = (s: campaign.CampaignStructure) => s.kind === "block" && s.block === "barrier" && s.h >= 2000 && Math.max(s.w, s.d) >= 8000;
const BUILDING_ROOF = ["#c3d3f2", "#b3c6ec", "#a3b8e4", "#cddaf5"];

/**
 * Paints the chapter's map `side` px square onto a new canvas from `make`. Deterministic: the
 * same world paints the same picture.
 */
export function paintMap(chapter: Chapter, side: number, make: Make, plants?: readonly Plant[]): HTMLCanvasElement | OffscreenCanvas {
  const canvas = make(side, side);
  const g = canvas.getContext("2d") as Ctx | null;
  if (!g) throw new Error("map-art: no 2d context");
  const b = mapBounds(chapter);
  const perM = side / b.size;
  const f = chapter.world.field;
  const water = chapter.world.waterMilli / 1000;
  const surface = buildSurface(f, chapter.roads);
  const width = f.cellsX + 1;
  const height = f.cellsZ + 1;
  const cellM = f.cellMilli / 1000;
  const heights = f.heights;
  const coast = chapter.coast;

  // Bilinear samples of the field (its vertices) at (x, z) m.
  const sample = (arr: ArrayLike<number>, stride: number, channel: number, x: number, z: number): number => {
    const fx = Math.max(0, Math.min(width - 1.001, (x - f.originXMilli / 1000) / cellM));
    const fz = Math.max(0, Math.min(height - 1.001, (z - f.originZMilli / 1000) / cellM));
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const at = (cx: number, cz: number) => arr[(cz * width + cx) * stride + channel]!;
    return lerp(lerp(at(ix, iz), at(ix + 1, iz), tx), lerp(at(ix, iz + 1), at(ix + 1, iz + 1), tx), tz);
  };

  /* -------------------------------------------------------------- ground and water */
  const image = g.createImageData(side, side);
  const px = image.data;
  const hRow = new Float32Array(side + 1);
  const hPrev = new Float32Array(side + 1);
  const step = b.size / side;
  for (let y = 0; y < side; y += 1) {
    const z = b.minZ + (y + 0.5) * step;
    for (let x = 0; x <= side; x += 1) hRow[x] = sample(heights, 1, 0, b.minX + (x + 0.5) * step, z) / 1000;
    for (let x = 0; x < side; x += 1) {
      const wx = b.minX + (x + 0.5) * step;
      const h = hRow[x]!;
      const o = (y * side + x) * 4;
      let r: number;
      let gg: number;
      let bb: number;
      const shoreM = sample(coast, 1, 0, wx, z) / 1000;
      if (h < water) {
        const depth = water - h;
        const t1 = smooth(0, 3, depth);
        const t2 = smooth(3, 14, depth);
        r = lerp(lerp(SHALLOW[0], MID[0], t1), DEEP[0], t2);
        gg = lerp(lerp(SHALLOW[1], MID[1], t1), DEEP[1], t2);
        bb = lerp(lerp(SHALLOW[2], MID[2], t1), DEEP[2], t2);
        // Foam just off the shore.
        const foam = shoreM > -4 ? smooth(-4, -0.3, shoreM) * 0.5 : 0;
        r = lerp(r, FOAM[0], foam);
        gg = lerp(gg, FOAM[1], foam);
        bb = lerp(bb, FOAM[2], foam);
      } else {
        r = sample(surface.albedo, 4, 0, wx, z);
        gg = sample(surface.albedo, 4, 1, wx, z);
        bb = sample(surface.albedo, 4, 2, wx, z);
        // Shaded from the north-west by the slope (the field's own normals).
        const nx = sample(surface.info, 4, 0, wx, z) / 127.5 - 1;
        const nz = sample(surface.info, 4, 1, wx, z) / 127.5 - 1;
        const lit = 0.92 + 1.1 * (-nx * 0.62 - nz * 0.62);
        const shade = Math.max(0.62, Math.min(1.22, lit));
        r *= shade;
        gg *= shade;
        bb *= shade;
        // Contours every 10 m (faint), heavier every 50 m.
        if (y > 0 && h > water + 1) {
          const band = Math.floor(h / 10);
          const right = Math.floor(hRow[x + 1]! / 10);
          const above = Math.floor(hPrev[x]! / 10);
          if (band !== right || band !== above) {
            const k = Math.max(band, right, above) % 5 === 0 ? 0.8 : 0.88;
            r *= k;
            gg *= k;
            bb *= k;
          }
        }
      }
      px[o] = r;
      px[o + 1] = gg;
      px[o + 2] = bb;
      px[o + 3] = 255;
    }
    hPrev.set(hRow);
  }
  g.putImageData(image, 0, 0);

  const toPx = (mx: number, mz: number): [number, number] => [(mx - b.minX) * perM, (mz - b.minZ) * perM];

  /* -------------------------------------------------------------- plants */
  {
    for (const p of plants ?? scatterPlants(chapter as campaign.ChapterWorld, surface)) {
      if (p.kind === "bush") continue;
      const [cx, cy] = toPx(p.x, p.z);
      const radius = (p.kind === "pine" ? 2 : 2.6) * p.scale * perM;
      g.fillStyle = "rgba(34, 48, 107, 0.28)";
      g.beginPath();
      g.arc(cx + radius * 0.35, cy + radius * 0.35, radius, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = p.kind === "pine" ? "#3f9c94" : "#2f7f8c";
      g.beginPath();
      g.arc(cx, cy, radius, 0, Math.PI * 2);
      g.fill();
    }
  }

  /* -------------------------------------------------------------- roads and piers */
  const roadPath = (road: campaign.Road) => {
    g.beginPath();
    for (let i = 0; i < road.xs.length; i += 1) {
      const [x, y] = toPx(road.xs[i]! / 1000, road.zs[i]! / 1000);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
  };
  g.lineCap = "round";
  g.lineJoin = "round";
  const dirt = chapter.roads.filter((r) => r.surface === "dirt");
  const paved = chapter.roads.filter((r) => r.surface !== "dirt");
  for (const road of dirt) {
    roadPath(road);
    g.strokeStyle = "rgba(75, 90, 134, 0.55)";
    g.lineWidth = (road.halfWidthMilli * 2) / 1000 * perM + 2;
    g.stroke();
    g.strokeStyle = "#b9c7e6";
    g.lineWidth = (road.halfWidthMilli * 2) / 1000 * perM;
    g.stroke();
  }
  for (const road of paved) {
    roadPath(road);
    g.strokeStyle = "#ffffff";
    g.lineWidth = (road.halfWidthMilli * 2) / 1000 * perM + 3;
    g.stroke();
    g.strokeStyle = "#4b5a86";
    g.lineWidth = (road.halfWidthMilli * 2) / 1000 * perM;
    g.stroke();
  }
  for (const road of paved) {
    roadPath(road);
    g.setLineDash([3 * perM, 3 * perM]);
    g.strokeStyle = "#ffd23f";
    g.lineWidth = Math.max(1, 0.25 * perM);
    g.stroke();
    g.setLineDash([]);
  }
  for (const pier of chapter.piers) {
    const [ax, ay] = toPx(pier.a.x / 1000, pier.a.z / 1000);
    const [bx, by] = toPx(pier.b.x / 1000, pier.b.z / 1000);
    g.beginPath();
    g.moveTo(ax, ay);
    g.lineTo(bx, by);
    g.lineCap = "butt";
    g.strokeStyle = "rgba(7, 11, 28, 0.45)";
    g.lineWidth = (pier.halfWidth * 2) / 1000 * perM + 3;
    g.stroke();
    g.strokeStyle = "#c98a5b";
    g.lineWidth = (pier.halfWidth * 2) / 1000 * perM;
    g.stroke();
    g.lineCap = "round";
  }

  /* -------------------------------------------------------------- buildings */
  // Shadows first (south-east of each, longer the taller), then the roofs over them.
  // The fences: thin steel lines.
  g.strokeStyle = "rgba(34, 48, 107, 0.9)";
  g.lineWidth = Math.max(1, 0.35 * perM);
  for (const s of chapter.structures.filter(fenceLike)) {
    const half = Math.max(s.w, s.d) / 2000;
    const alongZ = (s.facing % 2 === 1) !== s.d >= s.w;
    const [ax, ay] = toPx(s.x / 1000 - (alongZ ? 0 : half), s.z / 1000 - (alongZ ? half : 0));
    const [bx, by] = toPx(s.x / 1000 + (alongZ ? 0 : half), s.z / 1000 + (alongZ ? half : 0));
    g.beginPath();
    g.moveTo(ax, ay);
    g.lineTo(bx, by);
    g.stroke();
  }
  const rects = chapter.structures
    .filter((s) => (s.kind !== "block" || (s.block !== "crane-boom" && s.block !== "gate-beam")) && !fenceLike(s))
    .map((s) => {
      const w = (s.facing % 2 === 1 ? s.d : s.w) / 1000;
      const d = (s.facing % 2 === 1 ? s.w : s.d) / 1000;
      const [cx, cy] = toPx(s.x / 1000, s.z / 1000);
      return { s, cx, cy, w: w * perM, d: d * perM, h: s.h / 1000 };
    });
  for (const r of rects) {
    if (r.h < 1.2 || SURFACES.has(r.s.kind)) continue;
    const off = Math.min(10, 0.35 * r.h) * perM * 0.5;
    g.fillStyle = "rgba(34, 48, 107, 0.32)";
    if (r.s.shape === "cylinder") {
      g.beginPath();
      g.arc(r.cx + off, r.cy + off, r.w / 2, 0, Math.PI * 2);
      g.fill();
    } else {
      g.fillRect(r.cx - r.w / 2 + off, r.cy - r.d / 2 + off, r.w, r.d);
    }
  }
  for (const r of rects) {
    const s = r.s;
    const colour =
      s.kind === "block"
        ? s.block === "containers"
          ? CONTAINER_PAINT[Math.abs(s.variant) % CONTAINER_PAINT.length]!
          : (ROOF[s.block ?? ""] ?? "#a3b8e4")
        : s.kind === "runway" || s.kind === "apron" || s.kind === "helipad"
          ? ASPHALT_SURFACE
          : (ROOF[s.kind] ?? BUILDING_ROOF[Math.abs(s.variant + Math.round(s.x / 1000)) % BUILDING_ROOF.length]!);
    g.fillStyle = colour;
    g.strokeStyle = "rgba(7, 11, 28, 0.6)";
    g.lineWidth = Math.max(1, 0.18 * perM);
    if (s.shape === "cylinder") {
      g.beginPath();
      g.arc(r.cx, r.cy, r.w / 2, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    } else {
      g.fillRect(r.cx - r.w / 2, r.cy - r.d / 2, r.w, r.d);
      g.strokeRect(r.cx - r.w / 2, r.cy - r.d / 2, r.w, r.d);
      // A runway's worn markings: its centre dashes and the threshold bars at each end.
      if (s.kind === "runway") {
        const alongY = r.d >= r.w;
        const len = alongY ? r.d : r.w;
        const wide = alongY ? r.w : r.d;
        g.fillStyle = "rgba(255, 255, 255, 0.7)";
        const bar = (a: number, b: number, w: number, l: number) => (alongY ? g.fillRect(r.cx + a - w / 2, r.cy + b - l / 2, w, l) : g.fillRect(r.cx + b - l / 2, r.cy + a - w / 2, l, w));
        for (let t = -len / 2 + 10 * perM; t < len / 2 - 10 * perM; t += 7 * perM) bar(0, t + 1.8 * perM, Math.max(1, 0.4 * perM), 3.6 * perM);
        for (const end of [-1, 1]) for (let i = 0; i < 6; i += 1) bar(-wide / 2 + 1.5 * perM + i * ((wide - 3 * perM) / 5), end * (len / 2 - 3 * perM), Math.max(1, 0.55 * perM), 3.5 * perM);
      }
      // A ridge line on the bigger roofs.
      if (s.kind !== "block" && !SURFACES.has(s.kind) && r.w > 6 && r.d > 6) {
        g.beginPath();
        if (r.w >= r.d) {
          g.moveTo(r.cx - r.w / 2 + 2, r.cy);
          g.lineTo(r.cx + r.w / 2 - 2, r.cy);
        } else {
          g.moveTo(r.cx, r.cy - r.d / 2 + 2);
          g.lineTo(r.cx, r.cy + r.d / 2 - 2);
        }
        g.strokeStyle = "rgba(34, 48, 107, 0.3)";
        g.stroke();
      }
    }
  }
  return canvas;
}
