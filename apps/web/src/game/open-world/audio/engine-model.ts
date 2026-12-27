/**
 * A vehicle's sound as numbers (pure; engine-model.test.mts): a simulated engine RPM through gear
 * bands with short dips on each upshift, the throttle's load, and from those the idle and drive
 * loops' gains and playback rates; the tyres' skid, the gravel off the road, the wind with speed,
 * a scrape along a wall and a landing's thud. The audio runtime (soundscape.ts) feeds it the
 * sim's speed and the stick, and sets its loops from what this returns.
 *
 *   rpm          in gear g the speed's share of the kind's top runs between the gear's band
 *                (GEARS[kind]); the RPM goes from SHIFT_DOWN_RPM share at the band's foot to
 *                the redline at its top; an upshift dips the gain for SHIFT_DIP seconds while
 *                the RPM falls to the next gear's; standing still the throttle revs it a little
 *   idle/drive   an equal-power crossfade by the RPM over IDLE_BLEND's span
 *   rate         the drive loop at rpm / rpmRef within RATE_MIN..RATE_MAX (the manifest's rpmRef,
 *                else DEFAULT_RPM_REF), the idle loop by its own small range
 *   boost        a pitch lift and a little more gain
 */
export type EngineKind = "sports" | "muscle" | "suv" | "pickup" | "truck" | "boat";

export interface EngineSpec {
  idleRpm: number;
  redlineRpm: number;
  /** The top of each gear's band, as a share of top speed (the last is 1). */
  gears: readonly number[];
  /** The drive loop's assumed recording RPM when the manifest has none. */
  rpmRef: number;
  /** Seconds the gain dips for on an upshift. */
  shiftDip: number;
}

export const ENGINE_SPECS: Readonly<Record<EngineKind, EngineSpec>> = {
  sports: { idleRpm: 950, redlineRpm: 7800, gears: [0.16, 0.3, 0.46, 0.62, 0.8, 1], rpmRef: 5200, shiftDip: 0.11 },
  muscle: { idleRpm: 750, redlineRpm: 6200, gears: [0.2, 0.38, 0.58, 0.8, 1], rpmRef: 4200, shiftDip: 0.15 },
  suv: { idleRpm: 700, redlineRpm: 5600, gears: [0.2, 0.38, 0.58, 0.8, 1], rpmRef: 3800, shiftDip: 0.17 },
  pickup: { idleRpm: 700, redlineRpm: 5200, gears: [0.22, 0.42, 0.62, 0.82, 1], rpmRef: 3600, shiftDip: 0.18 },
  truck: { idleRpm: 600, redlineRpm: 3200, gears: [0.12, 0.24, 0.38, 0.54, 0.74, 1], rpmRef: 2200, shiftDip: 0.24 },
  // An outboard: no gears, the RPM follows the throttle and the speed.
  boat: { idleRpm: 800, redlineRpm: 5400, gears: [1], rpmRef: 3600, shiftDip: 0 },
};

export const RATE_MIN = 0.6;
export const RATE_MAX = 1.8;
/** The RPM's share of the band at its foot after an upshift. */
const SHIFT_DOWN_RPM = 0.52;
/** Downshift when the speed falls under this share of the gear below's top. */
const DOWNSHIFT_AT = 0.86;
/** The RPM rises and falls this fast (1/s), and faster through a shift. */
const RPM_UP = 9;
const RPM_DOWN = 6;
const RPM_SHIFT = 22;
/** The idle loop fades out and the drive loop in between these shares of the RPM's range. */
const IDLE_BLEND: readonly [number, number] = [0.04, 0.3];

export interface EngineState {
  gear: number;
  rpm: number;
  /** Seconds left of a shift's dip. */
  shift: number;
  /** The throttle's load, smoothed (0..1). */
  load: number;
  /** Shifts so far (for the tests and the debug readout). */
  shifts: number;
}

export function freshEngine(kind: EngineKind): EngineState {
  return { gear: 0, rpm: ENGINE_SPECS[kind].idleRpm, shift: 0, load: 0, shifts: 0 };
}

export interface EngineInput {
  /** |speed| over the kind's top speed (it may pass 1 boosting). */
  pace: number;
  /** -1..1: + on the gas (forward or, reversing, the brake pedal held back counts too). */
  throttle: number;
  boost: boolean;
  dt: number;
}

export interface EngineMix {
  idleGain: number;
  driveGain: number;
  idleRate: number;
  driveRate: number;
  /** 0..1: how hard it works (the throttle), for the boost whoosh and the exhaust. */
  load: number;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/** The band a pace falls in: [its foot, its top] for gear g. */
function band(spec: EngineSpec, g: number): [number, number] {
  return [g > 0 ? spec.gears[g - 1]! : 0, spec.gears[g]!];
}

/** The RPM gear g wants at a pace (and the throttle, for revving at a standstill). */
function gearRpm(spec: EngineSpec, g: number, pace: number, throttle: number): number {
  const [lo, hi] = band(spec, g);
  const t = clamp((pace - lo) / Math.max(1e-6, hi - lo), 0, 1);
  const span = spec.redlineRpm - spec.idleRpm;
  // First gear starts from idle; the others from part way up after the shift.
  const foot = g === 0 ? 0 : SHIFT_DOWN_RPM;
  let rpm = spec.idleRpm + span * (foot + (0.97 - foot) * t);
  // Held on the gas at a crawl: revs a little over idle.
  if (pace < 0.04) rpm = Math.max(rpm, spec.idleRpm + span * 0.28 * clamp(Math.abs(throttle), 0, 1));
  return rpm;
}

/** One step of the engine (mutates and returns `s`). */
export function stepEngine(s: EngineState, kind: EngineKind, input: EngineInput): EngineState {
  const spec = ENGINE_SPECS[kind];
  const dt = clamp(input.dt, 0, 0.1);
  const pace = Math.max(0, input.pace);
  const last = spec.gears.length - 1;
  // Up a gear past this one's top; down past the one below's top (with some room, so it doesn't hunt).
  if (s.gear < last && pace > spec.gears[s.gear]!) {
    s.gear += 1;
    s.shift = spec.shiftDip;
    s.shifts += 1;
  } else if (s.gear > 0 && pace < spec.gears[s.gear - 1]! * DOWNSHIFT_AT) {
    s.gear -= 1;
  }
  const want = gearRpm(spec, s.gear, pace, input.throttle);
  const rate = s.shift > 0 ? RPM_SHIFT : want > s.rpm ? RPM_UP : RPM_DOWN;
  s.rpm += (want - s.rpm) * (1 - Math.exp(-rate * dt));
  s.shift = Math.max(0, s.shift - dt);
  const gas = clamp(Math.abs(input.throttle), 0, 1);
  s.load += ((input.boost ? 1 : gas) - s.load) * (1 - Math.exp(-7 * dt));
  return s;
}

/** The loops' gains and rates for the engine now; `rpmRef` from the manifest's drive loop (0: the kind's default). */
export function engineMix(s: EngineState, kind: EngineKind, boost: boolean, rpmRef = 0, out?: EngineMix): EngineMix {
  const spec = ENGINE_SPECS[kind];
  const o = out ?? { idleGain: 0, driveGain: 0, idleRate: 1, driveRate: 1, load: 0 };
  const share = clamp((s.rpm - spec.idleRpm) / (spec.redlineRpm - spec.idleRpm), 0, 1);
  const x = clamp((share - IDLE_BLEND[0]) / (IDLE_BLEND[1] - IDLE_BLEND[0]), 0, 1);
  // Equal power: the sum of squares stays 1 through the blend.
  const dip = s.shift > 0 ? 0.55 : 1;
  const body = (0.5 + 0.5 * s.load) * dip * (boost ? 1.12 : 1);
  o.idleGain = Math.cos((x * Math.PI) / 2) * (0.75 + 0.25 * s.load);
  o.driveGain = Math.sin((x * Math.PI) / 2) * body;
  const ref = rpmRef > 0 ? rpmRef : spec.rpmRef;
  o.driveRate = clamp((s.rpm / ref) * (boost ? 1.06 : 1), RATE_MIN, RATE_MAX);
  o.idleRate = clamp(0.92 + share * 0.9 + s.load * 0.06, 0.85, 1.35);
  o.load = s.load;
  return o;
}

/* ------------------------------------------------------------------ tyres, wind, contact */

export interface TyreInput {
  /** m/s along the heading (signed). */
  speed: number;
  /** Turn rate, radians per second. */
  yawRate: number;
  /** m/s² the speed changed by (negative: slowing). */
  accel: number;
  handbrake: boolean;
  /** On asphalt or concrete. */
  paved: boolean;
  /** The kind's top speed, m/s. */
  top: number;
  boat: boolean;
}

export interface TyreMix {
  skid: number;
  gravel: number;
  wind: number;
}

/** Lateral grip (m/s²) the tyres hold before they squeal, and how much more is a full squeal. */
const GRIP = 7;
const GRIP_SPAN = 7;

/** The skid, gravel and wind loops' levels (0..1). A boat has no tyres: its wake and the wind. */
export function tyreMix(t: TyreInput, out?: TyreMix): TyreMix {
  const o = out ?? { skid: 0, gravel: 0, wind: 0 };
  const v = Math.abs(t.speed);
  o.wind = clamp((v - 7) / Math.max(1, t.top + 4 - 7), 0, 1) ** 1.4;
  if (t.boat) {
    o.skid = 0;
    o.gravel = 0;
    return o;
  }
  const lateral = Math.abs(v * t.yawRate);
  let skid = clamp((lateral - GRIP) / GRIP_SPAN, 0, 1);
  // The handbrake at speed locks the rear wheels; a hard stop squeals too.
  if (t.handbrake && v > 4) skid = Math.max(skid, clamp((v - 4) / 10, 0.35, 1));
  if (t.accel < -14 && v > 5) skid = Math.max(skid, clamp((-t.accel - 14) / 10, 0.25, 0.8));
  // Off the road the tyres slide on dirt: the gravel loop says it, not a squeal.
  o.skid = t.paved ? skid : skid * 0.25;
  o.gravel = t.paved ? 0 : clamp(v / 12, 0, 1) * (0.7 + 0.3 * skid);
  return o;
}

/**
 * How hard it grinds along something (0..1): the sim slides a car along a wall, so it moves less
 * than its speed says. `moved` and `expected` are metres over the same tick.
 */
export function scrapeAmount(moved: number, expected: number): number {
  if (expected < 0.035) return 0;
  const ratio = moved / expected;
  return clamp((0.9 - ratio) * 2.2, 0, 1);
}

/** A landing's thud (0..1) from the vertical speed lost in a tick (m/s, + when the fall stopped). */
export function landingThud(vyBefore: number, vyAfter: number): number {
  const stopped = vyAfter - vyBefore;
  if (vyBefore > -2.5 || stopped < 2) return 0;
  return clamp((stopped - 2) / 7, 0.15, 1);
}

/** A crash's weight from how fast it hit (mm/s): light under HEAVY_CRASH, heavy over; and its loudness (0..1). */
const HEAVY_CRASH_MILLI = 9000;
export function crashWeight(speedMilli: number): { heavy: boolean; volume: number } {
  const v = Math.max(0, speedMilli) / 1000;
  return { heavy: speedMilli >= HEAVY_CRASH_MILLI, volume: clamp(0.35 + v / 16, 0.35, 1) };
}
