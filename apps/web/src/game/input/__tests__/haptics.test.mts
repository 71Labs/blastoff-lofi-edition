/**
 * Controller rumble (input/haptics.ts) with a fake actuator and clock: the dual-rumble call, the
 * rate limit and coalescing, each preset's cooldown, a weaker rumble covered by what's playing,
 * stop, the setting, the Firefox pulse fallback and doing nothing without an actuator.
 */
import type { campaign } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { openRumble } from "@/game/open-world/rumble-view";
import { rumbleFor } from "../../ui/hud/feel-model";
import type { BattleEvent } from "../../contracts";
import { RUMBLE_MIN_GAP_MS, RUMBLE_PRESETS, Rumbler, explosionNearness, type RumbleTarget } from "../haptics";

interface Call {
  at: number;
  kind: "effect" | "reset" | "pulse";
  duration?: number;
  strong?: number;
  weak?: number;
}

function rig(target: "dual" | "pulse" | "none" = "dual") {
  let now = 1000;
  const calls: Call[] = [];
  const timers: { at: number; run: () => void; cancelled: boolean }[] = [];
  const pad: RumbleTarget =
    target === "dual"
      ? {
          vibrationActuator: {
            playEffect: (_type, p) => {
              calls.push({ at: now, kind: "effect", duration: p.duration, strong: p.strongMagnitude, weak: p.weakMagnitude });
              return Promise.resolve("complete");
            },
            reset: () => {
              calls.push({ at: now, kind: "reset" });
              return Promise.resolve("complete");
            },
          },
        }
      : target === "pulse"
        ? { hapticActuators: [{ pulse: (value, duration) => calls.push({ at: now, kind: "pulse", duration, strong: value }) }] }
        : {};
  const rumbler = new Rumbler({
    target: () => pad,
    now: () => now,
    schedule: (run, ms) => {
      const timer = { at: now + ms, run, cancelled: false };
      timers.push(timer);
      return timer;
    },
    cancel: (handle) => {
      (handle as { cancelled: boolean }).cancelled = true;
    },
  });
  /** Moves the clock on, running the timers that come due. */
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((t) => !t.cancelled && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      now = next.at;
      next.cancelled = true;
      next.run();
    }
    now = end;
  };
  return { rumbler, calls, advance };
}

describe("Rumbler", () => {
  it("plays a preset as one dual-rumble effect", () => {
    const { rumbler, calls } = rig();
    expect(rumbler.play("heavy-hit-dealt")).toBe(true);
    expect(calls).toEqual([{ at: 1000, kind: "effect", duration: 120, strong: 0.55, weak: 0.5 }]);
  });

  it("rate-limits to one call per gap and coalesces what comes between (strongest motors, longest time)", () => {
    const { rumbler, calls, advance } = rig();
    rumbler.play("pickup-tick");
    advance(10);
    expect(rumbler.play("light-hit-dealt")).toBe(true);
    advance(5);
    expect(rumbler.play("block")).toBe(true);
    expect(calls).toHaveLength(1);
    advance(RUMBLE_MIN_GAP_MS);
    expect(calls).toHaveLength(2);
    // light-hit 55 ms (0.05, 0.4) and block 85 ms (0.3, 0.6), merged.
    expect(calls[1]).toMatchObject({ at: 1000 + RUMBLE_MIN_GAP_MS, kind: "effect", duration: 85, strong: 0.3, weak: 0.6 });
  });

  it("never calls the actuator more than once per gap under a burst", () => {
    const { rumbler, calls, advance } = rig();
    const presets = ["light-hit-dealt", "hurt", "block", "heavy-hit-dealt", "car-crash", "perfect-dodge", "explosion"] as const;
    for (let i = 0; i < 60; i += 1) {
      rumbler.play(presets[i % presets.length]!, presets[i % presets.length] === "explosion" ? 3 : 0.7);
      advance(7);
    }
    advance(500);
    for (let i = 1; i < calls.length; i += 1) expect(calls[i]!.at - calls[i - 1]!.at).toBeGreaterThanOrEqual(RUMBLE_MIN_GAP_MS);
    expect(calls.length).toBeLessThanOrEqual(Math.ceil((60 * 7) / RUMBLE_MIN_GAP_MS) + 1);
  });

  it("drops a preset played again within its cooldown (a burst of pickups is one tick)", () => {
    const { rumbler, calls, advance } = rig();
    expect(rumbler.play("pickup-tick")).toBe(true);
    advance(RUMBLE_PRESETS["pickup-tick"].cooldown - 1);
    expect(rumbler.play("pickup-tick")).toBe(false);
    advance(1);
    expect(rumbler.play("pickup-tick")).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("drops a weaker rumble the one playing already covers", () => {
    const { rumbler, calls, advance } = rig();
    rumbler.play("death");
    advance(100);
    expect(rumbler.play("pickup-tick")).toBe(false);
    expect(rumbler.play("light-hit-dealt")).toBe(false);
    advance(100);
    expect(calls).toHaveLength(1);
  });

  it("keeps the tail of a strong rumble when a new effect cuts in", () => {
    const { rumbler, calls, advance } = rig();
    rumbler.play("guard-break"); // 220 ms, strong 0.85
    advance(60);
    // Weaker and over before it: covered.
    expect(rumbler.play("perfect-dodge")).toBe(false);
    expect(calls).toHaveLength(1);
    rumbler.play("hurt", 1); // 270 ms: runs past the guard break
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ duration: 270 });
    expect(calls[1]!.strong).toBeCloseTo(0.9);
    // The guard break's light motor (0.6) carries on under the hurt's (0.55).
    expect(calls[1]!.weak).toBeCloseTo(0.6);
  });

  it("stop() resets the motors and drops what's waiting", () => {
    const { rumbler, calls, advance } = rig();
    rumbler.play("explosion", 2);
    advance(10);
    rumbler.play("hurt", 1);
    rumbler.stop();
    advance(200);
    expect(calls.map((c) => c.kind)).toEqual(["effect", "reset"]);
    // Nothing playing: stop() stays quiet.
    rumbler.stop();
    expect(calls).toHaveLength(2);
  });

  it("does nothing while the setting is off or without an actuator", () => {
    const off = rig();
    off.rumbler.enabled = false;
    expect(off.rumbler.play("death")).toBe(false);
    expect(off.calls).toHaveLength(0);
    const none = rig("none");
    expect(none.rumbler.play("death")).toBe(false);
    none.rumbler.stop();
    expect(none.calls).toHaveLength(0);
  });

  it("falls back to Firefox's hapticActuators pulse", () => {
    const { rumbler, calls } = rig("pulse");
    rumbler.play("car-crash", 1);
    expect(calls).toEqual([{ at: 1000, kind: "pulse", duration: 310, strong: 1 }]);
  });

  it("scales hurt by the damage and an explosion by its distance", () => {
    const small = RUMBLE_PRESETS.hurt.effect(0.1)!;
    const big = RUMBLE_PRESETS.hurt.effect(0.9)!;
    expect(big.duration).toBeGreaterThan(small.duration);
    expect(big.strong).toBeGreaterThan(small.strong);
    expect(explosionNearness(2)).toBe(1);
    expect(explosionNearness(40)).toBe(0);
    expect(RUMBLE_PRESETS.explosion.effect(60)).toBeNull();
    expect(RUMBLE_PRESETS.explosion.effect(3)!.strong).toBeGreaterThan(RUMBLE_PRESETS.explosion.effect(25)!.strong);
  });
});

describe("what each mode rumbles for", () => {
  it("the island: hits by weight, hurt by damage, blasts by distance, your car's crashes, hard landings, death", () => {
    const ev = (kind: campaign.WorldEventKind, extra: Partial<campaign.WorldEvent> = {}) => ({ kind, index: 0, ...extra }) as campaign.WorldEvent;
    const near = { distance: 2, heavy: false, car: -1, fall: 0 };
    expect(openRumble(ev("foe-hit"), near)).toEqual({ preset: "light-hit-dealt", amount: 1 });
    expect(openRumble(ev("foe-hit"), { ...near, heavy: true })?.preset).toBe("heavy-hit-dealt");
    expect(openRumble(ev("foe-hit"), { ...near, distance: 30 })).toBeNull();
    expect(openRumble(ev("player-hurt", { amount: 40 }), near)).toEqual({ preset: "hurt", amount: 1 });
    expect(openRumble(ev("explode"), { ...near, distance: 12 })).toEqual({ preset: "explosion", amount: 12 });
    expect(openRumble(ev("crash", { speed: 14_000 }), { ...near, car: 0 })).toEqual({ preset: "car-crash", amount: 1 });
    expect(openRumble(ev("crash", { speed: 14_000 }), { ...near, car: 3 })).toBeNull();
    expect(openRumble(ev("land"), { ...near, fall: 1.2 })).toBeNull();
    expect(openRumble(ev("land"), { ...near, fall: 8 })?.preset).toBe("landing-hard");
    expect(openRumble(ev("player-dead"), near)?.preset).toBe("death");
    expect(openRumble(ev("boss-phase"), near)?.preset).toBe("boss-phase");
    expect(openRumble(ev("container-land"), { ...near, distance: 5 })?.preset).toBe("boss-slam");
    expect(openRumble(ev("perfect-dodge"), near)?.preset).toBe("perfect-dodge");
    expect(openRumble(ev("block"), near)?.preset).toBe("block");
    expect(openRumble(ev("guard-break"), near)?.preset).toBe("guard-break");
    expect(openRumble(ev("pickup"), near)?.preset).toBe("pickup-tick");
  });

  it("battle: your shots landing, hits on you, your knockdown", () => {
    const ctx = { playerTeam: 0 as const, controlledSlot: 0 as const };
    expect(rumbleFor({ kind: "shot", team: 0, slot: 0, result: "hit" } as unknown as BattleEvent, ctx)?.preset).toBe("light-hit-dealt");
    expect(rumbleFor({ kind: "shot", team: 0, slot: 0, result: "knockdown" } as unknown as BattleEvent, ctx)?.preset).toBe("heavy-hit-dealt");
    expect(rumbleFor({ kind: "hit", team: 0, slot: 0 } as unknown as BattleEvent, ctx)?.preset).toBe("hurt");
    expect(rumbleFor({ kind: "hit", team: 1, slot: 0 } as unknown as BattleEvent, ctx)).toBeNull();
    expect(rumbleFor({ kind: "knockdown", team: 0, slot: 0 } as unknown as BattleEvent, ctx)?.preset).toBe("death");
  });
});
