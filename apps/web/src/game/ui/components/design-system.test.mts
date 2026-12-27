/**
 * Design-system checks: WCAG contrast for every text token on
 * every surface it sits on, read straight from app/globals.css so a palette edit can't
 * silently break AA. Runs on game-core's vitest (see session/__tests__/vitest.config.mjs).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

type Rgba = [number, number, number, number];

const css = readFileSync(fileURLToPath(new URL("../../../app/globals.css", import.meta.url)), "utf8");

function parseColor(value: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex?.[1]) {
    const n = Number.parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const rgb = /^rgb\((\d+)\s+(\d+)\s+(\d+)(?:\s*\/\s*([\d.]+))?\)$/.exec(value);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  throw new Error(`Unparsed colour: ${value}`);
}

const TOKENS = new Map<string, Rgba>();
for (const match of css.matchAll(/--color-([a-z0-9-]+):\s*([^;]+);/g)) {
  const [, name, value] = match;
  if (name && value && value.trim() !== "initial") TOKENS.set(name, parseColor(value.trim()));
}

function token(name: string): Rgba {
  const value = TOKENS.get(name);
  if (!value) throw new Error(`Missing token --color-${name}`);
  return value;
}

/** `top` composited over an opaque `bottom`. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top[3];
  return [0, 1, 2].map((i) => Math.round(top[i]! * a + bottom[i]! * (1 - a))) as unknown as Rgba;
}

function mix(color: Rgba, amount: number, base: Rgba): Rgba {
  return over([color[0], color[1], color[2], amount], base);
}

function luminance([r, g, b]: Rgba): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrast(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE: Rgba = [255, 255, 255, 1];
/** The battle HUD's worst case: the overlay tint over a pure white patch of scene. */
const HUD_WORST = over(token("surface-overlay"), WHITE);

const SURFACES: Record<string, Rgba> = {
  page: token("surface-page"),
  panel: token("surface-panel"),
  raised: token("surface-raised"),
  control: token("surface-control"),
  "control-hover": token("surface-control-hover"),
  "hud-worst": HUD_WORST,
};

describe("palette contrast (WCAG AA)", () => {
  const bodyText = ["text-primary", "text-secondary", "text-muted", "accent-text"];
  for (const text of bodyText) {
    for (const [surface, background] of Object.entries(SURFACES)) {
      it(`${text} on ${surface} is at least 4.5:1`, () => {
        expect(contrast(token(text), background)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  for (const status of ["status-success", "status-warning", "status-danger"]) {
    for (const surface of ["page", "panel", "raised", "hud-worst"]) {
      it(`${status} text on ${surface} is at least 4.5:1`, () => {
        expect(contrast(token(status), SURFACES[surface]!)).toBeGreaterThanOrEqual(4.5);
      });
    }
    it(`ink on solid ${status} is at least 4.5:1`, () => {
      expect(contrast(token("ink"), token(status))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("button labels are at least 4.5:1 on every face and its hover", () => {
    for (const face of ["accent-solid", "accent-solid-hover", "snow", "snow-hover", "coral", "coral-hover", "ice"]) {
      expect(contrast(token("ink"), token(face)), face).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("muted text on snow is at least 4.5:1", () => {
    expect(contrast(token("text-on-snow-muted"), token("snow"))).toBeGreaterThanOrEqual(4.5);
  });

  it("text-muted on surface-sunken (an unselected segment's caption) is at least 4.5:1", () => {
    expect(contrast(token("text-muted"), token("surface-sunken"))).toBeGreaterThanOrEqual(4.5);
  });

  it("disabled button labels (text-muted on surface-control) stay readable", () => {
    expect(contrast(token("text-muted"), token("surface-control"))).toBeGreaterThanOrEqual(4.5);
  });

  const identity = [
    "team-home",
    "team-away",
  ];
  for (const name of identity) {
    it(`${name} is at least 3:1 as a fill or icon on page, panel and raised`, () => {
      for (const surface of ["page", "panel", "raised"]) {
        expect(contrast(token(name), SURFACES[surface]!)).toBeGreaterThanOrEqual(3);
      }
    });
    it(`chip labels (text-primary) on a ${name} tint are at least 4.5:1`, () => {
      expect(contrast(token("text-primary"), mix(token(name), 0.16, SURFACES.raised!))).toBeGreaterThanOrEqual(4.5);
    });
  }

  it("the focus ring is at least 3:1 on every surface", () => {
    for (const background of Object.values(SURFACES)) {
      expect(contrast(token("focus-ring"), background)).toBeGreaterThanOrEqual(3);
    }
  });

  it("a switch that is on stands out from the card it sits in (3:1)", () => {
    expect(contrast(token("ice"), token("surface-raised"))).toBeGreaterThanOrEqual(3);
  });
});
