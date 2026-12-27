/**
 * The story's client helpers (story-view.ts): the compass's maths, the world marker's clamping,
 * the tracker's text, the quest toasts, the journal's grouping and lore, the crew's "new" marker,
 * typing, the talk camera, the ending's shot and the completion feature check, on chapter 1.
 */
import { describe, expect, it } from "vitest";
import { campaign } from "@lofi/game-core";
import {
  COMPASS_SPAN,
  MARKER_FULL,
  MARKER_GONE,
  TALK_DIST,
  TALK_LENS_Y,
  TALK_SHIFT,
  TALK_LOOK_Y,
  bearingDegrees,
  compassDegrees,
  compassOffset,
  crewEntries,
  endingShot,
  formatDistance,
  hasNewToSay,
  hasStaff,
  journalGroups,
  loreEntries,
  markerOpacity,
  placeMarker,
  playTime,
  questToast,
  sameTracker,
  staffSkin,
  stripPlace,
  stripPosition,
  talkShot,
  trackerView,
  typedLength,
  wrapDegrees,
  type MarkerPlace,
  type Shot,
} from "./story-view";
import { OpenWalker, SIM_HZ, TALK_GAP_NEAR, TALK_GAP_SECONDS, TALK_GAP_TO } from "./walker";

const chapter = campaign.buildChapter1();
const sc = campaign.storyCtxOf(chapter)!;
const story = sc.story;
const out = (): MarkerPlace => ({ x: 0, y: 0, onScreen: false, angle: 0 });
const NO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

describe("the compass", () => {
  it("reads a view yaw as compass degrees: north looks -z, east +x", () => {
    expect(compassDegrees(Math.PI)).toBeCloseTo(0);
    expect(compassDegrees(Math.PI / 2)).toBeCloseTo(90);
    expect(compassDegrees(0)).toBeCloseTo(180);
    expect(compassDegrees(-Math.PI / 2)).toBeCloseTo(270);
    expect(compassDegrees(3 * Math.PI)).toBeCloseTo(0);
  });
  it("wraps degrees to -180..180", () => {
    expect(wrapDegrees(190)).toBe(-170);
    expect(wrapDegrees(-190)).toBe(170);
    expect(wrapDegrees(540)).toBe(180);
    expect(wrapDegrees(-180)).toBe(180);
    expect(wrapDegrees(0)).toBe(0);
  });
  it("finds a target's bearing from where you stand", () => {
    expect(bearingDegrees(0, 0, 0, -10)).toBeCloseTo(0);
    expect(bearingDegrees(0, 0, 10, 0)).toBeCloseTo(90);
    expect(bearingDegrees(0, 0, 0, 10)).toBeCloseTo(180);
    expect(bearingDegrees(0, 0, -10, 0)).toBeCloseTo(270);
    expect(bearingDegrees(5, 5, 15, -5)).toBeCloseTo(45);
  });
  it("puts east right of the middle looking north, and wraps across north", () => {
    expect(compassOffset(90, 0)).toBe(90);
    expect(compassOffset(270, 0)).toBe(-90);
    expect(compassOffset(10, 350)).toBe(20);
    expect(compassOffset(350, 10)).toBe(-20);
  });
  it("places headings on the strip, and none past its span", () => {
    expect(stripPosition(0, 0)).toBe(0);
    expect(stripPosition(COMPASS_SPAN, 0)).toBe(1);
    expect(stripPosition(-COMPASS_SPAN / 2, 0)).toBeCloseTo(-0.5);
    expect(stripPosition(COMPASS_SPAN + 1, 0)).toBeNull();
    expect(stripPosition(180, 0)).toBeNull();
  });
  it("clamps the objective to the strip's ends and says which", () => {
    expect(stripPlace(30, 0)).toEqual({ at: 30 / COMPASS_SPAN, past: 0 });
    expect(stripPlace(120, 0)).toEqual({ at: 1, past: 1 });
    expect(stripPlace(200, 0)).toEqual({ at: -1, past: -1 });
  });
  it("says distances in metres, then kilometres", () => {
    expect(formatDistance(7.6)).toBe("8 m");
    expect(formatDistance(999.4)).toBe("999 m");
    expect(formatDistance(1240)).toBe("1.2 km");
    expect(formatDistance(-3)).toBe("0 m");
  });
});

describe("the world marker", () => {
  const W = 1280;
  const H = 720;
  it("sits where its point is when that's on screen", () => {
    const p = placeMarker(0, 0, false, W, H, NO_INSETS, out());
    expect(p.onScreen).toBe(true);
    expect(p.x).toBeCloseTo(640);
    expect(p.y).toBeCloseTo(360);
    const q = placeMarker(0.5, -0.5, false, W, H, NO_INSETS, out());
    expect(q.x).toBeCloseTo(960);
    expect(q.y).toBeCloseTo(540);
  });
  it("clamps to the edge along the line from the middle when off screen", () => {
    const p = placeMarker(3, 0, false, W, H, NO_INSETS, out());
    expect(p.onScreen).toBe(false);
    expect(p.x).toBeCloseTo(W);
    expect(p.y).toBeCloseTo(360);
    expect(p.angle).toBeCloseTo(Math.PI / 2);
    const up = placeMarker(0.5, 4, false, W, H, NO_INSETS, out());
    expect(up.y).toBeCloseTo(0);
    expect(up.x).toBeGreaterThan(640);
    expect(up.x).toBeLessThan(800);
    expect(Math.abs(up.angle)).toBeLessThan(Math.PI / 4);
  });
  it("keeps inside the insets (the HUD's corners)", () => {
    const insets = { top: 100, right: 60, bottom: 140, left: 60 };
    const p = placeMarker(-5, 0, false, W, H, insets, out());
    expect(p.x).toBeCloseTo(60);
    expect(p.onScreen).toBe(false);
    const q = placeMarker(0, -0.99, false, W, H, insets, out());
    expect(q.onScreen).toBe(false);
    expect(q.y).toBeCloseTo(H - 140);
  });
  it("behind you: mirrored to the edge, at the foot when straight behind", () => {
    // A point behind you and to your right projects to the left, mirrored back to the right.
    const p = placeMarker(-0.3, 0.1, true, W, H, NO_INSETS, out());
    expect(p.onScreen).toBe(false);
    expect(p.x).toBeGreaterThan(640);
    expect(p.y).toBeGreaterThanOrEqual(360);
    const back = placeMarker(0, 0, true, W, H, NO_INSETS, out());
    expect(back.onScreen).toBe(false);
    expect(back.y).toBeCloseTo(H);
    expect(Math.abs(back.angle)).toBeCloseTo(Math.PI);
  });
  it("fades out as you reach it", () => {
    expect(markerOpacity(MARKER_GONE - 1)).toBe(0);
    expect(markerOpacity(MARKER_GONE)).toBe(0);
    expect(markerOpacity((MARKER_GONE + MARKER_FULL) / 2)).toBeCloseTo(0.5);
    expect(markerOpacity(MARKER_FULL + 100)).toBe(1);
  });
});

describe("the tracker", () => {
  it("shows a new game's quest and its first objective", () => {
    const state = campaign.createWorldState(chapter);
    const v = trackerView(campaign.trackedQuest(sc, state));
    expect(v).not.toBeNull();
    expect(v!.title).toBe("Out of the ice");
    expect(v!.main).toBe(true);
    expect(v!.text).toBe("Pull your staff from the ice");
    expect(v!.count).toBeNull();
    expect(v!.optional).toEqual([]);
  });
  it("counts an item objective and lists the optional ones", () => {
    const view: campaign.QuestView = {
      id: "q",
      index: 0,
      title: "Paw prints",
      giver: null,
      main: false,
      status: "active",
      stage: 0,
      stageId: "half",
      stages: 3,
      objectives: [
        { id: "a", text: "Find 4 caches", kind: "item", optional: false, done: false, progress: 3, of: 4, target: null },
        { id: "b", text: "Cut the feed", kind: "flag", optional: true, done: false, progress: 0, of: 1, target: null },
        { id: "c", text: "Done already", kind: "flag", optional: true, done: true, progress: 1, of: 1, target: null },
      ],
    };
    const v = trackerView(view)!;
    expect(v.text).toBe("Find 4 caches");
    expect(v.count).toBe("3/4");
    expect(v.optional).toEqual(["Cut the feed"]);
    expect(sameTracker(v, trackerView(view))).toBe(true);
    expect(sameTracker(v, { ...v, count: "4/4" })).toBe(false);
    expect(sameTracker(null, null)).toBe(true);
    expect(trackerView(null)).toBeNull();
  });
  it("says each quest event once, and nothing for a hidden quest", () => {
    const quests = [{ title: "Wheels" }, { title: "Unplugged", hidden: true }];
    expect(questToast({ kind: "quest-start", index: 0 }, quests)).toBe("New quest · Wheels");
    expect(questToast({ kind: "quest-stage", index: 0 }, quests)).toBe("Quest updated · Wheels");
    expect(questToast({ kind: "quest-complete", index: 0 }, quests)).toBe("Quest complete · Wheels");
    expect(questToast({ kind: "quest-start", index: 1 }, quests)).toBeNull();
    expect(questToast({ kind: "objective-update", index: 0 }, quests)).toBeNull();
    expect(questToast({ kind: "quest-start", index: 9 }, quests)).toBeNull();
  });
});

describe("the journal", () => {
  const entry = (id: string, status: campaign.QuestStatus, main: boolean): campaign.JournalEntry => ({ id, title: id, main, status, lines: [id] });
  it("splits active from done, the tracked one first", () => {
    const g = journalGroups([entry("m1", "complete", true), entry("m2", "active", true), entry("s1", "active", false), entry("s2", "complete", false)], "s1");
    expect(g.active.map((e) => e.id)).toEqual(["s1", "m2"]);
    expect(g.done.map((e) => e.id)).toEqual(["m1", "s2"]);
    expect(journalGroups([entry("a", "active", true)], null).active.map((e) => e.id)).toEqual(["a"]);
  });
  it("groups a real chapter's journal", () => {
    const state = campaign.createWorldState(chapter);
    const g = journalGroups(campaign.journal(sc, state));
    expect(g.active.map((e) => e.title)).toEqual(["Out of the ice"]);
    expect(g.done).toEqual([]);
  });
  it("lists the logs heard, then the lore entries unlocked with who they came from", () => {
    const logs = [
      { id: "log-a", title: "Pod flight recorder", district: "crash-beach" },
      { id: "log-b", title: "The mechanic's note", district: null },
    ];
    const districts = [{ id: "crash-beach", name: "Thaw Cove" }];
    const lore = [{ id: "roll-call", title: "The roll call", text: "A list of the crew.", from: "boulder" }, { id: "found", title: "Found", text: "Found it.", from: null }];
    const out = loreEntries(logs, districts, ["log-b", "log-a", "log-x"], lore, story.speakers);
    expect(out.map((l) => l.title)).toEqual(["The mechanic's note", "Pod flight recorder", "The roll call", "Found"]);
    expect(out[0]!.where).toBeNull();
    expect(out[1]!.where).toBe("Thaw Cove");
    expect(out[2]!.where).toBe("Boulder");
    expect(out[2]!.text).toBe("A list of the crew.");
    expect(out[3]!.where).toBeNull();
    expect(loreEntries(logs, districts, [], [], story.speakers).length).toBe(0);
  });
  it("reads the chapter's own lore once it unlocks", () => {
    const state = campaign.createWorldState(chapter);
    expect(campaign.loreJournal(story.lore, state)).toEqual([]);
    expect(campaign.completion(chapter, state).percent).toBe(0);
  });
  it("lists the crew, met or not, without the props or an unheard recording", () => {
    const state = campaign.createWorldState(chapter);
    const crew = crewEntries(story, state);
    const ids = crew.map((c) => c.id);
    expect(ids).toContain("pema");
    expect(ids).toContain("boulder");
    expect(ids).not.toContain("pod");
    expect(ids).not.toContain("workbench");
    expect(ids).not.toContain("tashi");
    expect(crew.every((c) => !c.met)).toBe(true);
    expect(crew.find((c) => c.id === "pema")!.where).toBe("Relay mast, second ring");
  });
});

describe("the crew and the dialogue", () => {
  it("marks a talk point with something unheard, and not once it's heard", () => {
    const state = campaign.createWorldState(chapter);
    const pod = sc.npcIndex.pod!;
    const bench = sc.npcIndex.workbench!;
    expect(hasNewToSay(story, state, pod)).toBe(true);
    expect(hasNewToSay(story, state, bench)).toBe(false);
    const c = campaign.pickConversation(story.dialogue, state, pod);
    const conv = story.dialogue.conversations[c]!;
    for (let k = 0; k < conv.count; k += 1) state.story.seen.push(story.dialogue.lines[conv.first + k]!.id);
    expect(hasNewToSay(story, state, pod)).toBe(false);
  });
  it("types a line out, all at once under reduced motion", () => {
    expect(typedLength("Hello there", 0)).toBe(0);
    expect(typedLength("Hello there", 100, 50)).toBe(5);
    expect(typedLength("Hello there", 10_000)).toBe(11);
    expect(typedLength("Hello there", 0, 48, true)).toBe(11);
  });
  it("frames the two from the side, the speaker a little off-centre, the reverse on the same side", () => {
    const shot: Shot = { x: 0, y: 0, z: 0, tx: 0, ty: 0, tz: 0 };
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 0, y: 0, z: 2 };
    talkShot(a, b, 1, shot);
    // Square to the line (x = 0), TALK_DIST out, slid toward the listener.
    expect(Math.abs(shot.x)).toBeCloseTo(TALK_DIST);
    expect(shot.z).toBeCloseTo(1 + TALK_SHIFT);
    expect(shot.y).toBeCloseTo(TALK_LENS_Y);
    expect(shot.ty).toBeCloseTo(TALK_LOOK_Y);
    // Aimed between them, toward the speaker: the speaker nearer the middle of the frame, both in it.
    const view = Math.atan2(shot.tx - shot.x, shot.tz - shot.z);
    const off = (p: { x: number; z: number }) => Math.abs(Math.atan2(Math.sin(Math.atan2(p.x - shot.x, p.z - shot.z) - view), Math.cos(Math.atan2(p.x - shot.x, p.z - shot.z) - view)));
    expect(off(a)).toBeGreaterThan(0.02);
    expect(off(a)).toBeLessThan(off(b));
    expect(off(b)).toBeLessThan(0.6);
    const side = Math.sign(shot.x);
    // The reverse shot (b speaking to a, the other side) stays on the same side of the line x = 0.
    talkShot(b, a, -1, shot);
    expect(Math.sign(shot.x)).toBe(side);
    expect(shot.z).toBeCloseTo(1 - TALK_SHIFT);
    // A shorter arm (a wall in the way) keeps the line.
    talkShot(a, b, 1, shot, 1.5);
    expect(Math.abs(shot.x)).toBeCloseTo(1.5);
  });
  it("eases the ending's shot from the camera out to the rocket", () => {
    const from: Shot = { x: 10, y: 80, z: -400, tx: 0, ty: 70, tz: -410 };
    const shot: Shot = { ...from };
    endingShot(0, from, { x: 0, y: 10, z: -410 }, 75, shot);
    expect(shot).toEqual(from);
    endingShot(2.4, from, { x: 0, y: 10, z: -410 }, 75, shot);
    expect(Math.hypot(shot.x, shot.z + 410)).toBeCloseTo(120);
    expect(shot.ty).toBeCloseTo(70);
    expect(shot.tx).toBeCloseTo(0);
  });
  it("says time played and knows the skins", () => {
    expect(playTime(65)).toBe("1:05");
    expect(playTime(3725)).toBe("1:02:05");
    expect(playTime(-1)).toBe("0:00");
    // Every skin the chapter has gets its own colours (none falls back to the standard staff's).
    for (const c of story.cosmetics) {
      expect(staffSkin(c.id).shaft).toMatch(/^#[0-9a-f]{6}$/);
      if (c.id !== "staff-standard") expect(staffSkin(c.id)).not.toEqual(staffSkin("staff-standard"));
    }
    expect(staffSkin("nope")).toEqual(staffSkin("staff-standard"));
  });
  it("has the staff only once it's taken from the ice in chapter 1 (an old save that took it keeps it)", () => {
    const fresh = campaign.createWorldState(chapter);
    expect(hasStaff(chapter.id, fresh.flags)).toBe(false);
    expect(hasStaff(chapter.id, [...fresh.flags, campaign.CH1_STAFF_FLAG])).toBe(true);
    expect(hasStaff("ch2", [])).toBe(true);
    // Taking it is the ice's second line, and the ice's talk point (where it lies) goes with it.
    const pod = sc.npcIndex["pod"]!;
    const line = story.dialogue.lines.find((l) => l.effects?.some((e) => e.kind === "setFlag" && e.flag === campaign.CH1_STAFF_FLAG));
    expect(line?.speaker).toBe("lofi");
    expect(story.npcs[pod]!.kind).toBe("prop");
  });
});

describe("the walker in a conversation", () => {
  /** A walker standing `dist` m in front of talk point `id`, facing it. */
  const by = (id: string, dist = 1.4): { w: OpenWalker; i: number } => {
    const i = sc.npcIndex[id]!;
    const fresh = campaign.createWorldState(chapter);
    const st = fresh.story.npcs[i]!;
    const a = (st.yaw * Math.PI * 2) / 256;
    const w = new OpenWalker(chapter, st.x / 1000 + Math.sin(a) * dist, st.z / 1000 + Math.cos(a) * dist);
    const b = w.state.player.body;
    const toward = Math.atan2(st.x - b.x, st.z - b.z);
    b.yaw = ((Math.round((toward / (Math.PI * 2)) * 256) % 256) + 256) % 256;
    return { w, i };
  };
  const ticks = (w: OpenWalker, n: number) => {
    for (let k = 0; k < n; k += 1) w.step();
  };
  it("talks on Interact, moves the highlight, picks a choice, and ends on a teleport", () => {
    const { w, i } = by("nima");
    ticks(w, 2);
    expect(w.state.story.talk).toBe(i);
    w.interact();
    ticks(w, 1);
    expect(w.state.dialogue?.npc).toBe(i);
    // On to the line with the choices (Interact after the guard's 12 ticks).
    for (let k = 0; k < 6 && (w.state.dialogue?.choices.length ?? 0) === 0; k += 1) {
      ticks(w, 13);
      w.interact();
      ticks(w, 1);
    }
    expect(w.state.dialogue?.choices.length).toBe(2);
    w.choiceStep(1);
    ticks(w, 1);
    expect(w.state.dialogue?.choice).toBe(1);
    w.choiceStep(-1);
    ticks(w, 1);
    expect(w.state.dialogue?.choice).toBe(0);
    ticks(w, 13);
    w.choose(0);
    ticks(w, 1);
    const nine = sc.questIndex["s-nine-lives"]!;
    expect(w.state.story.quests[nine]!.status).toBe("active");
    expect(w.log.some((e) => e.kind === "quest-start" && e.index === nine)).toBe(true);
    // Still talking: a teleport ends it (and says so).
    expect(w.state.dialogue).not.toBeNull();
    w.teleport(300, 360);
    expect(w.state.dialogue).toBeNull();
    expect(w.log.some((e) => e.kind === "dialogue-end")).toBe(true);
  });
  it("draws you back to TALK_GAP_TO from a crew member you start talking to up close, and back after (the sim's body stays put)", () => {
    const { w, i } = by("nima", 1.2);
    ticks(w, 2);
    const at = w.state.story.npcs[i]!;
    const body = { x: w.body.x, z: w.body.z };
    const near = Math.hypot(body.x - at.x, body.z - at.z) / 1000;
    expect(near).toBeLessThan(TALK_GAP_NEAR);
    w.interact();
    w.advance(1 / SIM_HZ);
    expect(w.state.dialogue?.npc).toBe(i);
    const feet = { x: 0, y: 0, z: 0 };
    // Partway after a frame or two, all the way after TALK_GAP_SECONDS.
    w.advance(0.05);
    w.drawn(feet);
    const part = Math.hypot(feet.x - at.x / 1000, feet.z - at.z / 1000);
    expect(part).toBeGreaterThan(near);
    expect(part).toBeLessThan(TALK_GAP_TO - 0.02);
    for (let k = 0; k < 10; k += 1) w.advance(TALK_GAP_SECONDS / 8);
    w.drawn(feet);
    expect(Math.hypot(feet.x - at.x / 1000, feet.z - at.z / 1000)).toBeCloseTo(TALK_GAP_TO, 2);
    expect(w.body.x).toBe(body.x);
    expect(w.body.z).toBe(body.z);
    // Ended: eased back to the sim's feet over TALK_GAP_SECONDS.
    w.endTalk();
    w.advance(TALK_GAP_SECONDS / 2);
    expect(Math.hypot(w.talkGap.x, w.talkGap.z)).toBeGreaterThan(0.01);
    for (let k = 0; k < 6; k += 1) w.advance(TALK_GAP_SECONDS / 4);
    expect(w.talkGap).toEqual({ x: 0, y: 0, z: 0 });
    // On the pier's edge, no further back than you could walk (not out over the water).
    const pier = by("drift", 1.2);
    ticks(pier.w, 2);
    pier.w.interact();
    pier.w.advance(1 / SIM_HZ);
    expect(pier.w.state.dialogue?.npc).toBe(pier.i);
    pier.w.advance(TALK_GAP_SECONDS * 2);
    const p = pier.w.drawn({ x: 0, y: 0, z: 0 });
    expect(campaign.standable(chapter.world, Math.round(p.x * 1000), Math.round(p.z * 1000))).toBe(true);
    // From further than TALK_GAP_NEAR: no gap.
    const far = by("nima", 1.9);
    ticks(far.w, 2);
    far.w.interact();
    far.w.advance(1 / SIM_HZ);
    expect(far.w.state.dialogue?.npc).toBe(far.i);
    far.w.advance(TALK_GAP_SECONDS * 2);
    expect(far.w.talkGap).toEqual({ x: 0, y: 0, z: 0 });
  });
  it("buys an upgrade and equips a skin between ticks, their events logged", () => {
    const { w } = by("workbench");
    w.state.inventory.scrap = 60;
    expect(w.buyUpgrade("staff")).toBe(true);
    expect(w.state.inventory.scrap).toBe(10);
    expect(w.buyUpgrade("staff")).toBe(false);
    expect(w.log.some((e) => e.kind === "upgrade" && e.id === "staff" && e.amount === 1)).toBe(true);
    expect(w.equipCosmetic("staff-beacon")).toBe(false);
    w.state.story.cosmetics.owned.push("staff-beacon");
    expect(w.equipCosmetic("staff-beacon")).toBe(true);
    expect(w.state.story.cosmetics.equipped).toBe("staff-beacon");
    expect(w.log.some((e) => e.kind === "cosmetic-equip")).toBe(true);
  });
});
