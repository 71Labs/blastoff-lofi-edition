import { campaign, openWorld } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { LEAF_SWING, SAVE_EVENTS, ToastQueue, blastShake, crackedRocks, doorLeaves, eventToast, flagRaise, handles, hatchOpen, hintPulse, hintsDrawn, hudCounts, keyName, leafPose, logTitles, specials, travelBeacons, valveTurn } from "./objects-view";
import { loadOpenSave, openSaveKey, writeOpenSave, type SaveStorage } from "./open-save";
import { NO_POWER, playPrompt } from "./traversal-view";
import { OpenWalker, SIM_HZ } from "./walker";

const ch = campaign.buildChapter1();
const o = ch.objects;

/** A walker standing `back` mm from (x, z) on the side `from` points to, facing it. */
function facing(x: number, z: number, from: { dx: number; dz: number }, back = 1200): OpenWalker {
  const at = { x: x + from.dx * back, z: z + from.dz * back };
  const state = campaign.createWorldState(ch, { x: at.x, z: at.z, yaw: openWorld.aimToward(x - at.x, z - at.z) });
  return new OpenWalker(ch, 0, 0, state);
}

function run(w: OpenWalker, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) w.advance(1 / SIM_HZ + 1e-9);
}

class MemoryStorage implements SaveStorage {
  readonly map = new Map<string, string>();
  full = false;
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.full) throw new DOMException("full", "QuotaExceededError");
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

describe("open world objects: what's drawn", () => {
  it("lays a door's leaves across its opening: one for a door, two for a gate, a slab for the Blast Gate", () => {
    const leaves = doorLeaves(o);
    o.doors.forEach((d, i) => {
      const mine = leaves.filter((l) => l.door === i);
      // Cracked rock has no leaf (it's drawn whole until a blast brings it down).
      if (d.style === "cracked") {
        expect(mine.length).toBe(0);
        return;
      }
      expect(mine.length).toBe(d.style === "gate" ? 2 : 1);
      const span = Math.hypot(d.b.x - d.a.x, d.b.z - d.a.z) / 1000;
      expect(mine.reduce((sum, l) => sum + l.w, 0)).toBeCloseTo(span, 5);
    });
    const slab = leaves.find((l) => l.style === "blast-gate")!;
    const pose = { x: 0, y: 0, z: 0, yaw: 0 };
    expect(leafPose(slab, 1, pose).y).toBeLessThan(slab.y - slab.h);
    expect(leafPose(slab, 0, pose).y).toBe(slab.y);
    const gate = leaves.find((l) => l.style === "gate")!;
    expect(leafPose(gate, 1, pose).yaw - gate.yaw).toBeCloseTo(gate.swing * LEAF_SWING, 6);
  });

  it("stands every lever and valve facing out from what it's on, and turns a valve's wheel with its hold", () => {
    const list = handles(ch);
    expect(list.length).toBe(o.interactables.filter((it) => it.kind === "lever" || it.kind === "valve").length);
    for (const h of list) expect(Number.isFinite(h.yaw)).toBe(true);
    const valve = list.find((h) => h.kind === "valve")!;
    const state = campaign.createWorldState(ch);
    expect(valveTurn(state, o, valve.interactable)).toBe(0);
    state.hold = { target: valve.interactable, ticks: 30 };
    expect(valveTurn(state, o, valve.interactable)).toBeCloseTo(Math.PI, 5);
    state.props.used[valve.interactable] = 1;
    expect(valveTurn(state, o, valve.interactable)).toBeCloseTo(Math.PI * 2, 5);
  });
});

describe("open world objects: the Undercroft and the outposts", () => {
  const U = campaign.CH1_UNDERCROFT_IDS;

  it("stands the cracked rock across the sea cave's opening, and its hints only while it stands", () => {
    const rocks = crackedRocks(o);
    expect(rocks).toHaveLength(1);
    const rock = rocks[0]!;
    const door = o.doors[rock.door]!;
    expect(door.id).toBe(U.door);
    expect(rock.w).toBeCloseTo(Math.hypot(door.b.x - door.a.x, door.b.z - door.a.z) / 1000, 5);
    expect(rock.h).toBeCloseTo(door.h / 1000, 5);
    const state = campaign.createWorldState(ch);
    expect(o.hints.length).toBeGreaterThanOrEqual(3);
    expect(hintsDrawn(ch, state).every(Boolean)).toBe(true);
    // The wall blown: its crack and glow go; the valve's glow stays until it's turned.
    campaign.setFlag(state.flags, campaign.CH1_UNDERCROFT_FLAGS.wall);
    const drawn = hintsDrawn(ch, state);
    o.hints.forEach((h, k) => expect(drawn[k], h.id).toBe(h.at !== U.door));
    const valve = o.interactables.findIndex((x) => x.id === U.valve);
    state.props.used[valve] = 1;
    expect(hintsDrawn(ch, state).some(Boolean)).toBe(false);
    // Faint but never out.
    for (let t = 0; t < 4; t += 0.05) {
      expect(hintPulse(t)).toBeGreaterThanOrEqual(0.35);
      expect(hintPulse(t)).toBeLessThanOrEqual(1);
    }
  });

  it("finds the crew flags, the hatches (the ramp's bolted) and the golden tin", () => {
    const list = specials(ch);
    expect(list.filter((s) => s.kind === "crew-flag")).toHaveLength(campaign.CH1_OUTPOSTS.length);
    const tin = list.find((s) => s.id === U.tin)!;
    expect(tin.kind).toBe("tin");
    expect(tin.y).toBeCloseTo(campaign.CH1_UNDERCROFT.chamberY, 3);
    const hatch = list.find((s) => s.id === U.hatch)!;
    const ramp = list.find((s) => s.id === U.rampHatch)!;
    expect(hatch.bolted).toBe(false);
    expect(ramp.bolted).toBe(true);
    const state = campaign.createWorldState(ch);
    expect(hatchOpen(state, o, hatch)).toBe(false);
    campaign.setFlag(state.flags, campaign.CH1_UNDERCROFT_FLAGS.hatch);
    expect(hatchOpen(state, o, hatch)).toBe(true);
    expect(hatchOpen(state, o, ramp)).toBe(false);
  });

  it("raises a cleared outpost's crew flag with the hold, and says so with its reward", () => {
    const post = campaign.CH1_OUTPOSTS.find((x) => x.id === "outpost-west-bay")!;
    const k = o.interactables.findIndex((x) => x.id === campaign.crewFlagId(post.id));
    const it = o.interactables[k]!;
    const w = facing(it.pos.x, it.pos.z, { dx: 0, dz: 1 }, 900);
    run(w, 2);
    expect(playPrompt(ch, w.state)).toMatchObject({ interact: "Clear the outpost first", locked: true });
    w.state.cleared.push(post.id);
    expect(playPrompt(ch, w.state)).toMatchObject({ interact: "Raise the crew flag", hold: 0 });
    expect(flagRaise(w.state, o, k)).toBe(0);
    w.log.length = 0;
    w.interact();
    w.holdInteract(true);
    run(w, 45);
    const half = flagRaise(w.state, o, k);
    expect(half).toBeGreaterThan(0.35);
    expect(half).toBeLessThan(0.65);
    expect(playPrompt(ch, w.state).hold).toBeCloseTo(half, 1);
    run(w, 50);
    expect(flagRaise(w.state, o, k)).toBe(1);
    expect(campaign.hasFlag(w.state.flags, campaign.outpostFlag(post.id))).toBe(true);
    const titles = logTitles(ch);
    const counts = hudCounts(ch, w.state);
    const toasts = w.log.map((e) => eventToast(e, counts, titles)).filter(Boolean);
    // One toast: the outpost taken with its reward and the count (its own message is quiet).
    expect(toasts).toEqual([`${post.name} taken · +30 scrap, a flask · 1 of ${campaign.CH1_OUTPOSTS.length}`]);
    expect(SAVE_EVENTS.has("outpost")).toBe(true);
  });

  it("toasts the Undercroft's discovery by name", () => {
    const counts = hudCounts(ch, campaign.createWorldState(ch));
    expect(eventToast({ kind: "discovery", index: 0, id: "undercroft", text: "The Undercroft" }, counts, logTitles(ch))).toBe("Discovered · The Undercroft");
    // Other messages still show.
    expect(eventToast({ kind: "message", index: -1, text: "Up through the hatch: the Rocket Dock's back ramp." }, counts, logTitles(ch))).toBe("Up through the hatch: the Rocket Dock's back ramp.");
  });
});

describe("open world objects: prompts, strikes, flasks, travel", () => {
  it("prompts a locked gate with its line, and a valve's hold as it fills", () => {
    const gate = o.doors.find((d) => d.id === "door-pump-yard-e")!;
    const it = o.interactables[gate.interactable]!;
    const w = facing(it.pos.x, it.pos.z, { dx: 1, dz: 0 }, 900);
    const locked = playPrompt(ch, w.state);
    expect(locked.locked).toBe(true);
    expect(locked.interact).toBe("Pressure lock: vent the pipeline");

    const valve = o.interactables.find((x) => x.id === "valve-pump-1")!;
    const h = handles(ch).find((x) => o.interactables[x.interactable]!.id === "valve-pump-1")!;
    const wv = facing(valve.pos.x, valve.pos.z, { dx: Math.sin(h.yaw), dz: Math.cos(h.yaw) }, 800);
    expect(playPrompt(ch, wv.state)).toMatchObject({ interact: "Turn valve", hold: 0 });
    wv.interact();
    wv.holdInteract(true);
    run(wv, 30);
    const half = playPrompt(ch, wv.state).hold!;
    expect(half).toBeGreaterThan(0.3);
    expect(half).toBeLessThan(0.7);
    run(wv, 40);
    expect(campaign.hasFlag(wv.state.flags, campaign.CH1_FLAGS.valve1)).toBe(true);
  });

  it("says a lift without power has none", () => {
    const k = ch.traversal.lifts.findIndex((l) => l.id === "lift-crane");
    const lift = ch.traversal.lifts[k]!;
    const c = campaign.areaCentre(lift.area);
    const state = campaign.createWorldState(ch, { x: c.x + 1500, z: c.z });
    const w = new OpenWalker(ch, 0, 0, state);
    expect(Math.abs(w.body.y - lift.bottom)).toBeLessThanOrEqual(1000);
    expect(playPrompt(ch, w.state)).toMatchObject({ interact: NO_POWER, locked: true });
    w.state.flags.push(campaign.CH1_FLAGS.cranePower);
    expect(playPrompt(ch, w.state).interact).not.toBe(NO_POWER);
  });

  it("strikes a crate in front of you: it breaks, its scrap drops, a toast says what you picked up", () => {
    const crate = o.crates[0]!;
    const w = facing(crate.x, crate.z, { dx: 0, dz: 1 });
    // On your feet first (a fresh state lands on its first tick).
    run(w, 2);
    w.log.length = 0;
    const pressed = w.state.tick;
    w.attack();
    run(w, 1);
    // The press starts the light; its strike lands at the hit frame, ~0.19 s (11-12 ticks) later.
    expect(w.log.map((e) => e.kind)).toContain("attack");
    expect(w.log.some((e) => e.kind === "strike")).toBe(false);
    run(w, 13);
    const kinds = w.log.map((e) => e.kind);
    expect(kinds).toContain("strike");
    const landed = w.log.find((e) => e.kind === "strike")!.tick - pressed;
    expect(landed).toBeGreaterThanOrEqual(11);
    expect(landed).toBeLessThanOrEqual(12);
    expect(kinds).toContain("crate-break");
    expect(w.state.props.crates[0]).toBe(1);
    expect(w.log.every((e, i) => i === 0 || e.seq === w.log[i - 1]!.seq + 1)).toBe(true);
    const counts = hudCounts(ch, w.state);
    expect(eventToast({ kind: "pickup", index: -1, amount: 5 }, counts, new Map())).toBe("+5 scrap");
    expect(eventToast({ kind: "fragment", index: 0, amount: 3 }, counts, new Map())).toBe(`Signal fragment · 3 of ${o.fragments.length}`);
    expect(keyName("motor-pool")).toBe("Motor Pool key");
  });

  it("drinks a flask only when hurt, keeps your health through a teleport, and respawns at full health", () => {
    const w = new OpenWalker(ch, ch.spawns.start.x / 1000, ch.spawns.start.z / 1000);
    w.flask();
    run(w, 1);
    expect(w.state.inventory.flasks).toBe(o.rules.startFlasks);
    w.state.player.hp = 30;
    w.flask();
    run(w, 1);
    // The flask is spent at once; its +42 comes 0.7 s into the drink.
    expect(w.state.inventory.flasks).toBe(o.rules.startFlasks - 1);
    expect(w.state.player.hp).toBe(30);
    run(w, Math.ceil(0.7 * SIM_HZ) - 2);
    expect(w.state.player.hp).toBe(30);
    run(w, 2);
    expect(w.state.player.hp).toBe(72);
    expect(w.log.some((e) => e.kind === "flask" && e.text === "42")).toBe(true);
    w.teleport(ch.spawns.start.x / 1000 + 20, ch.spawns.start.z / 1000);
    expect(w.state.player.hp).toBe(72);
    w.state.player.hp = 0;
    w.respawn();
    expect(w.state.player.hp).toBe(o.rules.playerMaxHp);
    const at = campaign.respawnSpot(ch, w.state);
    expect(w.body.x).toBe(at.x);
    expect(w.body.z).toBe(at.z);
  });

  it("lights a beacon, lists it for fast travel, and travels there (logging the travel)", () => {
    const b = o.beacons[1]!;
    const w = facing(b.at.x, b.at.z, { dx: 0, dz: 1 }, 1500);
    w.interact();
    run(w, 1);
    expect(w.log.some((e) => e.kind === "beacon-lit")).toBe(true);
    expect(w.log.some((e) => SAVE_EVENTS.has(e.kind))).toBe(true);
    const lit = travelBeacons(ch, w.state);
    expect(lit.map((x) => x.index)).toEqual([1]);
    expect(lit[0]!.name).toBe(ch.districts.find((d) => d.id === b.district)!.name);
    w.teleport(ch.spawns.start.x / 1000, ch.spawns.start.z / 1000);
    const seq = w.seq;
    expect(w.fastTravel(1)).toBe(true);
    expect(w.body.x).toBe(b.spot.x);
    expect(w.log.at(-1)).toMatchObject({ kind: "fast-travel", seq: seq + 1 });
    expect(w.fastTravel(0)).toBe(false);
  });

  it("shakes harder the nearer a blast", () => {
    expect(blastShake(2)).toBe(1);
    expect(blastShake(20)).toBeGreaterThan(blastShake(30));
    expect(blastShake(60)).toBe(0);
  });

  it("keeps a few toasts, freshening a repeat", () => {
    const t = new ToastQueue();
    t.push("Saved", 0);
    t.push("Saved", 100);
    expect(t.items.length).toBe(1);
    for (const n of [1, 2, 3, 4]) t.push(`+${n} scrap`, 1000);
    expect(t.items.length).toBe(3);
    expect(t.prune(10_000)).toBe(true);
    expect(t.items.length).toBe(0);
  });
});

describe("open world save", () => {
  it("saves and restores the island (crates broken, a fragment taken, a beacon lit)", () => {
    const store = new MemoryStorage();
    const w = new OpenWalker(ch, ch.spawns.start.x / 1000, ch.spawns.start.z / 1000);
    w.state.props.crates[3] = 1;
    w.state.props.fragments[2] = 1;
    w.state.inventory.fragments = 1;
    w.state.props.used[o.beacons[0]!.interactable] = 1;
    expect(writeOpenSave(ch, "me", w.state, { unlocked: 1, selected: 0, cleared: [0], checkpoints: [] }, store)).toBe(true);
    const back = loadOpenSave(ch, "me", store);
    expect(back.note).toBe("restored");
    expect(back.progress.cleared).toEqual([0]);
    expect(campaign.persistentHash(ch, back.state)).toBe(campaign.persistentHash(ch, w.state));
    expect(back.state.props.crates[3]).toBe(1);
    expect(travelBeacons(ch, back.state).map((b) => b.index)).toEqual([0]);
  });

  it("starts fresh on a corrupt save, and never throws on a full or blocked storage", () => {
    const store = new MemoryStorage();
    store.setItem(openSaveKey("me"), "{not json");
    const corrupt = loadOpenSave(ch, "me", store);
    expect(corrupt.note).toBe("corrupt");
    expect(campaign.objectsUntouched(corrupt.state)).toBe(true);

    store.full = true;
    expect(writeOpenSave(ch, "me", corrupt.state, corrupt.progress, store)).toBe(false);
    const blocked: SaveStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
      removeItem: () => {},
    };
    expect(loadOpenSave(ch, "me", blocked).note).toBe("blocked");
    expect(loadOpenSave(ch, "me", null).note).toBe("fresh");
  });
});
