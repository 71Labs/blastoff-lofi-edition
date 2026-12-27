/**
 * Small canvas textures drawn at runtime (nothing to download): the team ring decals and
 * the carried-fuel count badges.
 */
import { SRGBColorSpace, type Texture } from "three";
import type { TeamId } from "../contracts";
import { SCENE_BACKGROUND } from "../world/palette";
import { PAINT_2D, livePaintedTexture, paintedTexture } from "@/game/canvas-2d";

const RING_PX = 256;

/**
 * Drawn in white on black so the material colour tints the ring and leaves the shadow
 * dark. Team identity doesn't rely on colour: team 0 (you) is a solid ring, team 1 (the
 * rival) is a dashed ring. Both carry a notch at the front (texture bottom = local +Z)
 * that shows which way the agent is heading.
 */
export function ringTexture(team: TeamId): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = RING_PX;
  canvas.height = RING_PX;
  const ctx = canvas.getContext("2d", PAINT_2D);
  if (ctx) {
    const c = RING_PX / 2;
    // Contact shadow: a soft dark disc that grounds the character.
    const shadow = ctx.createRadialGradient(c, c, 0, c, c, c * 0.8);
    shadow.addColorStop(0, "rgba(0, 0, 0, 0.55)");
    shadow.addColorStop(0.6, "rgba(0, 0, 0, 0.35)");
    shadow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = shadow;
    ctx.fillRect(0, 0, RING_PX, RING_PX);

    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = RING_PX * 0.075;
    ctx.lineCap = "round";
    const radius = c * 0.84;
    if (team === 0) {
      ctx.beginPath();
      ctx.arc(c, c, radius, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      const dashes = 8;
      const gap = 0.32;
      for (let i = 0; i < dashes; i += 1) {
        const start = (i / dashes) * Math.PI * 2 + gap / 2;
        ctx.beginPath();
        ctx.arc(c, c, radius, start, start + (Math.PI * 2) / dashes - gap);
        ctx.stroke();
      }
    }
    // Heading notch at the bottom edge (local +Z after the decal is laid flat).
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.moveTo(c, RING_PX - 2);
    ctx.lineTo(c - RING_PX * 0.1, RING_PX - RING_PX * 0.14);
    ctx.lineTo(c + RING_PX * 0.1, RING_PX - RING_PX * 0.14);
    ctx.closePath();
    ctx.fill();
  }
  const texture = paintedTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

const BADGE_PX = 128;

/**
 * The canvas font for the count badges: the HUD's display face (Gluten, extra bold; it has no
 * italic) so the numbers over the characters match the HUD's, then fallbacks.
 * `family` is the value of --font-gluten, which next/font sets on <html>.
 */
export function badgeFont(px: number, family: string): string {
  const face = family.trim();
  return `800 ${px}px ${face ? `${face}, ` : ""}"Arial Narrow", sans-serif`;
}

/** The display font's family list from the page, or "" outside a browser. */
function displayFamily(): string {
  try {
    return getComputedStyle(document.documentElement).getPropertyValue("--font-gluten");
  } catch {
    return "";
  }
}

/**
 * A round count badge: dark disc, fuel-coloured rim and digit. If the display font hasn't
 * loaded yet, the badge is drawn with the fallback now and redrawn once it arrives.
 */
export function badgeTexture(count: number, fuelColor: string): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = BADGE_PX;
  canvas.height = BADGE_PX;
  const ctx = canvas.getContext("2d", PAINT_2D);
  if (!ctx) return blankTexture(canvas);

  const font = badgeFont(Math.round(BADGE_PX * 0.62), displayFamily());
  const draw = () => {
    const c = BADGE_PX / 2;
    ctx.clearRect(0, 0, BADGE_PX, BADGE_PX);
    ctx.fillStyle = SCENE_BACKGROUND;
    ctx.beginPath();
    ctx.arc(c, c, c * 0.9, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = BADGE_PX * 0.08;
    ctx.strokeStyle = fuelColor;
    ctx.stroke();
    ctx.fillStyle = fuelColor;
    ctx.font = font;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    // Nudge down a touch: digits sit high on their middle baseline.
    ctx.fillText(String(count), c, c + BADGE_PX * 0.04);
  };
  draw();
  // Painted again when the display font arrives, so it keeps its canvas (canvas-2d.ts).
  const painted = livePaintedTexture(canvas);
  const texture = painted.texture;
  texture.colorSpace = SRGBColorSpace;

  const fonts = typeof document !== "undefined" ? document.fonts : undefined;
  if (fonts && !fonts.check(font, String(count))) {
    fonts
      .load(font, String(count))
      .then(() => {
        draw();
        painted.capture();
      })
      .catch(() => {
        // Keep the fallback drawing.
      });
  }
  return texture;
}

/* ------------------------------------------------------ portrait badges */

/** One badge per atlas cell: 4 x 2 cells of 256 px (six actors, power-of-two atlas). */
const PORTRAIT_CELL_PX = 256;
export const PORTRAIT_ATLAS_COLUMNS = 4;
export const PORTRAIT_ATLAS_ROWS = 2;
/** The pointer's tip, as a fraction of the cell height from the bottom (the sprite's pivot). */
export const PORTRAIT_TIP_V = 6 / PORTRAIT_CELL_PX;

/** Badge body and pointer, in cell pixels. */
const BODY = { left: 22, top: 8, size: 212 };
const POINTER = { top: 206, tip: PORTRAIT_CELL_PX - 6, halfWidth: 30 };
const OUTLINE_PX = 7;
const FRAME_PX = 13;
/** Corner radius of your crew's rounded square (the rival's badge is a circle). */
const SQUARE_RADIUS = 52;

/**
 * Traces the badge body. Team identity doesn't rely on colour: your crew's badges are
 * rounded squares (like the crew cards in the HUD), the rival's are circles (like the
 * rival avatars in the HUD).
 */
function traceBody(ctx: CanvasRenderingContext2D, team: TeamId, x: number, y: number, inset: number, begin = true): void {
  const left = x + BODY.left + inset;
  const top = y + BODY.top + inset;
  const size = BODY.size - inset * 2;
  if (begin) ctx.beginPath();
  if (team === 1) {
    ctx.moveTo(left + size, top + size / 2);
    ctx.arc(left + size / 2, top + size / 2, size / 2, 0, Math.PI * 2);
  } else {
    ctx.roundRect(left, top, size, size, Math.max(4, SQUARE_RADIUS - inset));
  }
}

function tracePointer(ctx: CanvasRenderingContext2D, x: number, y: number, grow: number): void {
  const c = x + PORTRAIT_CELL_PX / 2;
  ctx.beginPath();
  ctx.moveTo(c - POINTER.halfWidth - grow, y + POINTER.top - grow);
  ctx.lineTo(c + POINTER.halfWidth + grow, y + POINTER.top - grow);
  ctx.lineTo(c, y + POINTER.tip + grow * 0.6);
  ctx.closePath();
}

/** Mixes a #rrggbb colour toward white (amount > 0) or black (amount < 0). */
function shade(hex: string, amount: number): string {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  const target = amount >= 0 ? 255 : 0;
  const t = Math.min(1, Math.abs(amount));
  const channel = (shift: number) => {
    const c = (value >> shift) & 255;
    return Math.round(c + (target - c) * t);
  };
  return `rgb(${channel(16)}, ${channel(8)}, ${channel(0)})`;
}

/**
 * Draws one portrait badge into its atlas cell: a dark outline (it reads on the pale deck
 * and on space), a glossy team-coloured frame with a pointer toward the head, and the
 * character's portrait (the HUD cards' art) on a dark backdrop. `portrait` may be null
 * while it loads: the frame draws empty and is redrawn once it arrives.
 */
export function drawPortraitBadge(
  ctx: CanvasRenderingContext2D,
  cell: number,
  team: TeamId,
  color: string,
  portrait: HTMLImageElement | null,
): void {
  const x = (cell % PORTRAIT_ATLAS_COLUMNS) * PORTRAIT_CELL_PX;
  const y = Math.floor(cell / PORTRAIT_ATLAS_COLUMNS) * PORTRAIT_CELL_PX;
  ctx.save();
  ctx.clearRect(x, y, PORTRAIT_CELL_PX, PORTRAIT_CELL_PX);

  // Outline: body and pointer grown by OUTLINE_PX.
  ctx.fillStyle = SCENE_BACKGROUND;
  traceBody(ctx, team, x, y, -OUTLINE_PX);
  ctx.fill();
  tracePointer(ctx, x, y, OUTLINE_PX);
  ctx.fill();

  // Glossy frame: light at the top, deep at the bottom.
  const frame = ctx.createLinearGradient(0, y + BODY.top, 0, y + POINTER.tip);
  frame.addColorStop(0, shade(color, 0.45));
  frame.addColorStop(0.45, color);
  frame.addColorStop(1, shade(color, -0.35));
  ctx.fillStyle = frame;
  tracePointer(ctx, x, y, 0);
  ctx.fill();
  traceBody(ctx, team, x, y, 0);
  ctx.fill();

  // Portrait window.
  traceBody(ctx, team, x, y, FRAME_PX);
  ctx.save();
  ctx.clip();
  const cx = x + BODY.left + BODY.size / 2;
  const cy = y + BODY.top + BODY.size / 2;
  const backdrop = ctx.createRadialGradient(cx, cy - 20, 10, cx, cy, BODY.size * 0.6);
  backdrop.addColorStop(0, shade(color, -0.45));
  backdrop.addColorStop(1, SCENE_BACKGROUND);
  ctx.fillStyle = backdrop;
  ctx.fillRect(x, y, PORTRAIT_CELL_PX, PORTRAIT_CELL_PX);
  if (portrait) {
    // The badge's picture is the face already: all of it, whatever its size.
    const inner = BODY.size - FRAME_PX * 2;
    ctx.drawImage(portrait, x + BODY.left + FRAME_PX, y + BODY.top + FRAME_PX, inner, inner);
  }
  // Glass sheen over the top of the window.
  const sheen = ctx.createLinearGradient(0, y + BODY.top, 0, cy);
  sheen.addColorStop(0, "rgba(255, 255, 255, 0.28)");
  sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, PORTRAIT_CELL_PX, cy - y);
  ctx.restore();

  // Thin light rim between frame and window, and a highlight along the frame's top.
  traceBody(ctx, team, x, y, FRAME_PX);
  ctx.lineWidth = 3;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
  ctx.stroke();
  // The frame ring only (body minus window), lit from above.
  traceBody(ctx, team, x, y, 0);
  traceBody(ctx, team, x, y, FRAME_PX, false);
  ctx.save();
  ctx.clip("evenodd");
  const gloss = ctx.createLinearGradient(0, y + BODY.top, 0, y + BODY.top + BODY.size * 0.5);
  gloss.addColorStop(0, "rgba(255, 255, 255, 0.6)");
  gloss.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = gloss;
  ctx.fillRect(x, y, PORTRAIT_CELL_PX, PORTRAIT_CELL_PX);
  ctx.restore();
  ctx.restore();
}

/** Portraits decode once per page and are shared by every battle. */
const portraits = new Map<string, Promise<HTMLImageElement | null>>();

export function loadPortrait(url: string): Promise<HTMLImageElement | null> {
  const cached = portraits.get(url);
  if (cached) return cached;
  const image = new Image();
  image.decoding = "async";
  image.src = url;
  const loaded = image
    .decode()
    .then(() => image)
    .catch(() => {
      // Try again next battle; this one keeps the empty frame.
      portraits.delete(url);
      return null;
    });
  portraits.set(url, loaded);
  return loaded;
}

/**
 * The atlas canvas and its texture; the caller draws the cells, then calls `capture()` to
 * copy them into the texture (canvas-2d.ts), and owns the texture.
 */
export function portraitAtlas(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null; texture: Texture; capture(): void } {
  const canvas = document.createElement("canvas");
  canvas.width = PORTRAIT_CELL_PX * PORTRAIT_ATLAS_COLUMNS;
  canvas.height = PORTRAIT_CELL_PX * PORTRAIT_ATLAS_ROWS;
  const ctx = canvas.getContext("2d", PAINT_2D);
  const painted = livePaintedTexture(canvas);
  painted.texture.colorSpace = SRGBColorSpace;
  painted.texture.anisotropy = 4;
  return { canvas, ctx, texture: painted.texture, capture: painted.capture };
}

/** A transparent texture the size of `canvas` (no 2D context to paint with). */
function blankTexture(canvas: HTMLCanvasElement): Texture {
  return paintedTexture(canvas);
}
