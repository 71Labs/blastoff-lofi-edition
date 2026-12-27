/**
 * Chapter 1, "The Silent Beacon": world objects (campaign/objects.ts resolves them; sim.ts runs
 * them). Placed on the districts' structures and the traversal (so a structure that moves takes
 * its objects with it), in metres, x east and -z north:
 *
 *   doors (13)      the Blast Gate (open across Launch Avenue; the west lookout's lever, which needs
 *                   the pipeline vented, shuts and opens it) and its two wicket doors between the pillars and the walls; the Motor
 *                   Pool's alley between hangars 1 and 2 (the west gate needs the mechanic's key,
 *                   the east one opens from the lever inside); two yard gates between the Container
 *                   Yard's west stacks; three backyard gates between the Crew Quarters' houses; the
 *                   Pump Station's yard between pump sheds 2 and 3 (both gates held by the pressure
 *                   lock until the pipeline is vented); the Undercroft's cracked rock (undercroft.ts).
 *   levers (12)     three valves on the pump sheds (all three: "pipeline-vented"); the Blast Gate's
 *                   lever and its floodlights on the two lookouts; the Motor Pool alley's gate; the
 *                   crane's power (its lift runs only with it on); the lighthouse lamp, the relay
 *                   mast's lights, the cove pier's lights; on the relay mast's top, a held one-way
 *                   lever that cuts the relay feed ("relay-cut": the Frostwarden's armour goes);
 *                   the Undercroft's hidden valve (its lift's power).
 *   lift power      the crane's lift (its lever), the gantry's (the Frostwarden defeated: the
 *                   gantry route opens; its ladder is the long way up).
 *   crates (50)     by the cracked ice and the huts, the Motor Pool's tanks and hangars, the Container
 *                   Yard's aisles, the Crew Quarters' yards, Signal Hill, the Pump Station, the
 *                   plaza and the Rocket Dock, the lighthouse shed.
 *   barrels (32)    fuel: the Motor Pool's pumps and tanks, the Pump Station, the plaza's tanks, a
 *                   few in the yards and by the ice; clusters close enough to chain; two by the
 *                   Undercroft's cracked rock.
 *   caches (8)      Momo's: behind the Motor Pool's alley gates, in the Pump Station's yard, on
 *                   a container stack, the Signal Hill lookout, the keeper's roof, the sea-cave
 *                   shelf, a Crew Quarters roof, the gantry's top. The 8th gives a flask slot.
 *   fragments (24)  on the relay mast's top and ring, the zipline ends, the sea stacks, under the
 *                   cove pier (a swim), the cliff shelves, the lighthouse top, the crane cab, the
 *                   gantry top, the catwalk, container tops, hut porches, lifeguard towers, roofs.
 *   logs (11)       one in each district and three more (the crane cab, West Bay, Tashi's in the
 *                   Undercroft); the mechanic's gives the Motor Pool alley's key.
 *   specials        the Undercroft's golden tin and its two hatches (undercroft.ts), the outposts'
 *                   five crew flags (outposts.ts); the Undercroft's discovery and hints.
 *
 * Everything stands on ground, a deck or a top a body reaches by the traversal; nothing stands in a
 * solid, on a road, at a ladder, line, pad or lift, by a vehicle's spot or a trial's marker; each
 * door spans its opening from side to side (test/campaign-objects.test.ts checks all of it).
 */
import type { Climb } from "../../buildings";
import { type Condition, allOf, flagIs, hasItem } from "../../interactables";
import type { CacheDef, DoorDef, FragmentDef, LeverDef, LightDef, LogDef, ObjectDefs, PropDef } from "../../objects";
import type { CampaignStructure } from "../../structures";
import type { Traversal } from "../../traversal";
import type { Pier } from "../../world";
import { CH1_BOSS_FLAGS } from "./bosses";
import type { Ch1DistrictId } from "./districts";
import { outpostSpecials } from "./outposts";
import { undercroftObjects } from "./undercroft";

const m = (metres: number): number => Math.round(metres * 1000);

export interface Ch1ObjectContext {
  structures: readonly CampaignStructure[];
  climbs: readonly Climb[];
  traversal: Traversal;
  piers: readonly Pier[];
  /** The ground (or deck) a body stands on at (x, z) mm. */
  standY: (x: number, z: number) => number;
}

type D = Ch1DistrictId | null;

function find(ctx: Ch1ObjectContext, id: string): CampaignStructure {
  const s = ctx.structures.find((x) => x.id === id);
  if (!s) throw new Error(`chapter 1 objects: no structure ${id}`);
  return s;
}

function byId<X extends { id: string }>(list: readonly X[], id: string): X {
  const x = list.find((e) => e.id === id);
  if (!x) throw new Error(`chapter 1 objects: no ${id}`);
  return x;
}

/** A climbable structure's standable top (its centre and height). */
function climbTop(ctx: Ch1ObjectContext, structure: string): { x: number; y: number; z: number } {
  const c = ctx.climbs.find((x) => x.structure === structure);
  if (!c) throw new Error(`chapter 1 objects: ${structure} has no climb`);
  return { x: c.top.x, y: c.top.y, z: c.top.z };
}

const topOf = (s: CampaignStructure): number => s.y + s.h;

/* ------------------------------------------------------------------ flags */

export const CH1_FLAGS = {
  valve1: "valve-pump-1",
  valve2: "valve-pump-2",
  valve3: "valve-pump-3",
  vented: "pipeline-vented",
  blastGate: "blast-gate-shut",
  floodlights: "blast-gate-floodlights",
  motorAlley: "motor-alley-gate",
  cranePower: "crane-power",
  lighthouseLamp: "lighthouse-lamp",
  mastLights: "relay-mast-lights",
  pierLights: "pier-lights",
  relayCut: CH1_BOSS_FLAGS.relayCut,
  dockwarden: CH1_BOSS_FLAGS.dockwarden,
  title: CH1_BOSS_FLAGS.title,
  haulback: CH1_BOSS_FLAGS.haulback,
} as const;

/** The key the mechanic's log gives (the Motor Pool alley's west gate). */
export const CH1_MOTOR_POOL_KEY = "motor-pool";

const VENTED: Condition = flagIs(CH1_FLAGS.vented);

/* ------------------------------------------------------------------ doors */

function door(id: string, district: D, ax: number, az: number, bx: number, bz: number, h: number, style: DoorDef["style"], o: Partial<Pick<DoorDef, "requires" | "lockedPrompt" | "link" | "open">> = {}): DoorDef {
  return { id, district, a: { x: m(ax), z: m(az) }, b: { x: m(bx), z: m(bz) }, h: m(h), style, ...o };
}

function ch1Doors(ctx: Ch1ObjectContext): DoorDef[] {
  // Each door's ends are the faces of the solids either side of its opening.
  const face = (id: string): { minX: number; maxX: number; minZ: number; maxZ: number } => {
    const s = find(ctx, id);
    const odd = s.facing % 2 === 1;
    const hx = (odd ? s.d : s.w) / 2000;
    const hz = (odd ? s.w : s.d) / 2000;
    return { minX: s.x / 1000 - hx, maxX: s.x / 1000 + hx, minZ: s.z / 1000 - hz, maxZ: s.z / 1000 + hz };
  };
  const pw = face("launch-plaza:gate-pillar-1");
  const pe = face("launch-plaza:gate-pillar-2");
  const ww = face("launch-plaza:wall-1");
  const we = face("launch-plaza:wall-2");
  const gz = (ww.minZ + ww.maxZ) / 2;
  const h1 = face("motor-pool:hangar-1");
  const h2 = face("motor-pool:hangar-2");
  const yard = (a: string, b: string, z: number): [number, number, number, number] => [face(a).maxX, z, face(b).minX, z];
  const house = (north: string, south: string, x: number): [number, number, number, number] => [x, face(north).maxZ, x, face(south).minZ];
  const ps2 = face("pump-station:pump-shed-2");
  const ps3 = face("pump-station:pump-shed-3");
  return [
    // The Blast Gate stands open across Launch Avenue; with the pipeline vented, the west lookout's lever shuts (and opens) it.
    door("door-blast-gate", "launch-plaza", pw.maxX, gz, pe.minX, gz, 8, "blast-gate", { open: true, link: CH1_FLAGS.blastGate, lockedPrompt: "Worked from the west lookout" }),
    door("door-blast-wicket-w", "launch-plaza", ww.maxX, gz, pw.minX, gz, 4, "door"),
    door("door-blast-wicket-e", "launch-plaza", pe.maxX, gz, we.minX, gz, 4, "door"),
    door("door-motor-alley-w", "motor-pool", h1.minX + 0.2, h1.maxZ, h1.minX + 0.2, h2.minZ, 4, "gate", {
      requires: hasItem(`key:${CH1_MOTOR_POOL_KEY}`),
      lockedPrompt: "Locked: the mechanic has the key",
    }),
    door("door-motor-alley-e", "motor-pool", h1.maxX - 0.2, h1.maxZ, h1.maxX - 0.2, h2.minZ, 4, "gate", { link: CH1_FLAGS.motorAlley, lockedPrompt: "Opened from inside" }),
    door("door-yard-gate-1", "container-yard", ...yard("container-yard:containers-17", "container-yard:containers-18", 216), 2.6, "gate"),
    door("door-yard-gate-2", "container-yard", ...yard("container-yard:containers-22", "container-yard:containers-23", 227), 2.6, "gate"),
    door("door-crew-yard-1", "crew-quarters", ...house("crew-quarters:house-3", "crew-quarters:house-1", 46.6), 2.4, "gate"),
    door("door-crew-yard-2", "crew-quarters", ...house("crew-quarters:house-4", "crew-quarters:house-2", 23), 2.4, "gate"),
    door("door-crew-yard-3", "crew-quarters", ...house("crew-quarters:house-5", "crew-quarters:house-7", 55.4), 2.4, "gate"),
    door("door-pump-yard-e", "pump-station", ps2.maxX - 0.4, ps3.maxZ, ps2.maxX - 0.4, ps2.minZ, 3, "gate", { requires: VENTED, lockedPrompt: "Pressure lock: vent the pipeline" }),
    door("door-pump-yard-w", "pump-station", ps2.minX + 0.4, ps3.maxZ, ps2.minX + 0.4, ps2.minZ, 3, "gate", { requires: VENTED, lockedPrompt: "Pressure lock: vent the pipeline" }),
  ];
}

/* ------------------------------------------------------------------ levers and valves */

function lever(id: string, district: D, x: number, z: number, flag: string, o: Partial<LeverDef> = {}): LeverDef {
  return { id, kind: "lever", district, x: m(x), z: m(z), flag, prompt: "Pull lever", ...o };
}

function valve(id: string, x: number, z: number, flag: string): LeverDef {
  return { id, kind: "valve", district: "pump-station", x: m(x), z: m(z), flag, prompt: "Turn valve", holdTicks: 60 };
}

function ch1Levers(ctx: Ch1ObjectContext): LeverDef[] {
  const lookW = climbTop(ctx, "launch-plaza:lookout-1");
  const lookE = climbTop(ctx, "launch-plaza:lookout-2");
  const crane = find(ctx, "container-yard:crane-1");
  const ps1 = find(ctx, "pump-station:pump-shed-1");
  const ps2 = find(ctx, "pump-station:pump-shed-2");
  const ps3 = find(ctx, "pump-station:pump-shed-3");
  const light = find(ctx, "lighthouse:lighthouse-1");
  const mastTop = byId(ctx.traversal.decks, "mast-top");
  const pier = byId(ctx.piers, "cove-pier");
  return [
    valve("valve-pump-1", (ps1.x + ps1.w / 2) / 1000 + 0.6, ps1.z / 1000, CH1_FLAGS.valve1),
    // Shed 2's south face and shed 3's north face (their other faces are the yard between them).
    valve("valve-pump-2", ps2.x / 1000, (ps2.z + ps2.d / 2) / 1000 + 0.6, CH1_FLAGS.valve2),
    valve("valve-pump-3", ps3.x / 1000, (ps3.z - ps3.d / 2) / 1000 - 0.6, CH1_FLAGS.valve3),
    lever("lever-blast-gate", "launch-plaza", lookW.x / 1000, lookW.z / 1000 - 1, CH1_FLAGS.blastGate, {
      y: lookW.y,
      requires: VENTED,
      lockedPrompt: "No pressure: vent the pipeline at the Pump Station",
    }),
    lever("lever-floodlights", "launch-plaza", lookE.x / 1000, lookE.z / 1000 - 1, CH1_FLAGS.floodlights, { y: lookE.y }),
    lever("lever-motor-alley", "motor-pool", 349, 26.2, CH1_FLAGS.motorAlley),
    lever("lever-crane-power", "container-yard", (crane.x + crane.w / 2) / 1000 + 0.7, crane.z / 1000, CH1_FLAGS.cranePower),
    lever("lever-lighthouse-lamp", "lighthouse", light.x / 1000 - 2, light.z / 1000 + 0.5, CH1_FLAGS.lighthouseLamp, { y: topOf(light) }),
    lever("lever-mast-lights", "signal-hill", mastTop.area.shape === "box" ? (mastTop.area.maxX - 700) / 1000 : 0, mastTop.area.shape === "box" ? (mastTop.area.minZ + 500) / 1000 : 0, CH1_FLAGS.mastLights, { y: mastTop.y }),
    lever("lever-pier-lights", "crash-beach", (pier.b.x - 1500) / 1000, (pier.b.z - 500) / 1000, CH1_FLAGS.pierLights, { y: pier.b.y }),
    // The relay feed, cut at the mast's top (by its east edge, 1.5 m from the lights' lever, across from the ladder): held, one way.
    lever("lever-relay-feed", "signal-hill", mastTop.area.shape === "box" ? (mastTop.area.maxX - 500) / 1000 : 0, mastTop.area.shape === "box" ? (mastTop.area.minZ + mastTop.area.maxZ) / 2000 + 0.3 : 0, CH1_FLAGS.relayCut, {
      y: mastTop.y,
      prompt: "Cut the relay feed",
      holdTicks: 90,
      once: true,
    }),
  ];
}

/* ------------------------------------------------------------------ crates and barrels */

const crate = (id: string, district: D, x: number, z: number, scrap: number, y?: number): PropDef => (y === undefined ? { id, district, x: m(x), z: m(z), scrap } : { id, district, x: m(x), z: m(z), y, scrap });
const barrel = (id: string, district: D, x: number, z: number): PropDef => ({ id, district, x: m(x), z: m(z) });

/** Crates in a district, numbered; scrap 3-8 by a fixed pattern. */
function crates(district: Exclude<D, null>, at: readonly [number, number][], first = 1): PropDef[] {
  return at.map(([x, z], i) => crate(`crate-${district}-${first + i}`, district, x, z, 3 + (((first + i) * 5) % 6)));
}

function barrels(district: Exclude<D, null>, at: readonly [number, number][]): PropDef[] {
  return at.map(([x, z], i) => barrel(`barrel-${district}-${i + 1}`, district, x, z));
}

function ch1Crates(): PropDef[] {
  return [
    ...crates("crash-beach", [
      [317.5, 365.5],
      [317.5, 367],
      [334, 345.5],
      [347.8, 333.8],
      [296, 384.5],
      [311.5, 393],
    ]),
    ...crates("motor-pool", [
      [295.5, 2.5],
      [296.8, 2.5],
      [285.5, 20],
      [286, 47.5],
      [308.5, 56.5],
      [308.5, 57.8],
      [352, 22],
      [353.3, 22],
      [344.5, 66],
    ]),
    ...crates("container-yard", [
      [6, 210.5],
      [7.3, 210.5],
      [6.6, 211.8],
      [30, 222],
      [31.3, 222],
      [40, 233],
      [24, 244.5],
      [108, 211],
      [109.3, 211],
      [114, 244.5],
    ]),
    ...crates("crew-quarters", [
      [50.2, -50],
      [50.2, -51.4],
      [20, -46.4],
      [58.5, 7.5],
      [12, 16.4],
      [78, -48],
      [2, -45.5],
    ]),
    ...crates("signal-hill", [
      [-258.5, -18],
      [-258.5, -19.3],
      [-235.5, -33],
      [-234.2, -33],
    ]),
    ...crates("pump-station", [
      [-160.5, -230.5],
      [-160.5, -231.8],
      [-168, -220.5],
      [-176.5, -193.5],
      [-152, -178],
      [-118, -203],
    ]),
    ...crates("launch-plaza", [
      [-22, -275],
      [-22, -276.3],
      [34, -300.5],
      [-11, -330],
      [11, -330],
      [-30, -345],
    ]),
    ...crates("lighthouse", [
      [345, -326.5],
      [346.3, -326.5],
    ]),
  ];
}

function ch1Barrels(): PropDef[] {
  return [
    ...barrels("crash-beach", [
      [306.8, 364],
      [306.6, 365.4],
    ]),
    ...barrels("motor-pool", [
      [303.6, 33.4],
      [304.4, 34.3],
      [303.4, 35.3],
      [303.6, 38.6],
      [304.5, 39.5],
      [301.6, 66.5],
      [302.4, 67.3],
      [356, 25.8],
    ]),
    ...barrels("container-yard", [
      [28, 211],
      [28.8, 211.8],
      [106, 222],
      [106.8, 221.2],
    ]),
    ...barrels("crew-quarters", [
      [66, -54],
      [66.8, -54.7],
    ]),
    ...barrels("signal-hill", [[-256.5, -10.5]]),
    ...barrels("pump-station", [
      [-178, -237],
      [-177.2, -237.8],
      [-178, -238.6],
      [-162, -205],
      [-161.2, -205.8],
      [-120.5, -213],
      [-119.7, -213.8],
    ]),
    ...barrels("launch-plaza", [
      [34.5, -322],
      [35.3, -322.8],
      [34.5, -323.6],
      [-40.5, -301.5],
      [-39.7, -302.3],
      [3.5, -340.5],
    ]),
  ];
}

/* ------------------------------------------------------------------ caches, fragments, logs */

function ch1Caches(ctx: Ch1ObjectContext): CacheDef[] {
  const cache = (id: string, district: D, x: number, z: number, scrap: number, y?: number): CacheDef => (y === undefined ? { id, district, x: m(x), z: m(z), scrap } : { id, district, x: m(x), z: m(z), y, scrap });
  const stack = ctx.structures.find((s) => s.block === "containers" && s.x === m(10) && s.z === m(183));
  if (!stack) throw new Error("chapter 1 objects: no container stack at (10, 183)");
  const look = climbTop(ctx, "signal-hill:lookout-1");
  const keeper = find(ctx, "lighthouse:house-1");
  const shelf = byId(ctx.traversal.decks, "sea-caves-shelf");
  const roof = find(ctx, "crew-quarters:house-5");
  const gantry = find(ctx, "launch-plaza:gantry-1");
  return [
    cache("cache-motor-alley", "motor-pool", 345, 22.5, 40),
    cache("cache-pump-yard", "pump-station", -170, -223, 40),
    cache("cache-container-stack", "container-yard", 6, 182, 25, topOf(stack)),
    cache("cache-signal-lookout", "signal-hill", look.x / 1000 - 1, look.z / 1000 - 1, 25, look.y),
    cache("cache-keeper-roof", "lighthouse", keeper.x / 1000 - 2, keeper.z / 1000 - 1.5, 30, topOf(keeper)),
    cache("cache-sea-caves", null, -306, -357.5, 30, shelf.y),
    cache("cache-crew-roof", "crew-quarters", roof.x / 1000 + 1.9, roof.z / 1000 + 2.4, 25, topOf(roof)),
    cache("cache-gantry-top", "launch-plaza", gantry.x / 1000 - 2.5, gantry.z / 1000 - 2.5, 50, topOf(gantry)),
  ];
}

function ch1Fragments(ctx: Ch1ObjectContext): FragmentDef[] {
  const tr = ctx.traversal;
  const frag = (id: string, district: D, where: string, x: number, z: number, y?: number): FragmentDef => (y === undefined ? { id, district, where, x, z } : { id, district, where, x, z, y });
  const zipEnd = (id: string, line: string, district: D, where: string): FragmentDef => {
    const z = byId(tr.ziplines, line);
    return frag(id, district, where, z.b.x, z.b.z, z.b.y);
  };
  const deck = (id: string): { x: number; z: number; y: number } => {
    const d = byId(tr.decks, id);
    if (d.area.shape !== "box") throw new Error(`chapter 1 objects: ${id} isn't a box`);
    return { x: (d.area.minX + d.area.maxX) / 2, z: (d.area.minZ + d.area.maxZ) / 2, y: d.y };
  };
  const climb = (id: string, structure: string, district: D, where: string): FragmentDef => {
    const t = climbTop(ctx, structure);
    return frag(id, district, where, t.x, t.z, t.y);
  };
  const mastTop = deck("mast-top");
  const ring = deck("mast-ring-2-s");
  const cab = deck("crane-cab-deck");
  const caves = deck("sea-caves-shelf");
  const cliffs = deck("north-cliffs-shelf");
  const stack3 = deck("sea-stack-3-top");
  const stack1 = deck("sea-stack-1-top");
  const catwalk = byId(tr.decks, "pump-catwalk");
  const light = find(ctx, "lighthouse:lighthouse-1");
  const gantry = find(ctx, "launch-plaza:gantry-1");
  const hangar = find(ctx, "motor-pool:hangar-2");
  const wall = find(ctx, "launch-plaza:wall-2");
  const north = ctx.structures.find((s) => s.block === "containers" && s.x === m(78) && s.z === m(227))!;
  const low = ctx.structures.find((s) => s.block === "containers" && s.x === m(42) && s.z === m(205))!;
  const pier = byId(ctx.piers, "cove-pier");
  // Under the pier where the water is deep enough to swim: 45% of the way out.
  const under = { x: Math.round(pier.a.x + ((pier.b.x - pier.a.x) * 45) / 100), z: Math.round(pier.a.z + ((pier.b.z - pier.a.z) * 45) / 100) };
  return [
    frag("frag-mast-top", "signal-hill", "Relay mast top", mastTop.x + m(0.7), mastTop.z + m(1), mastTop.y),
    frag("frag-mast-ring", "signal-hill", "Relay mast, second ring", ring.x, ring.z, ring.y),
    zipEnd("frag-zip-crew", "zip-signal-crew", "crew-quarters", "Zipline end, Crew Quarters"),
    zipEnd("frag-zip-westbay", "zip-signal-westbay", null, "Zipline end, West Bay"),
    zipEnd("frag-zip-pump-crew", "zip-pump-crew", null, "Zipline end, under Signal Hill"),
    zipEnd("frag-zip-blast-gate", "zip-blast-gate", null, "Zipline end, the Coast Road"),
    frag("frag-sea-stack-3", null, "The tallest sea stack", stack3.x - m(2), stack3.z - m(1), stack3.y),
    frag("frag-sea-stack-1", null, "The north sea stack", stack1.x + m(2), stack1.z + m(2), stack1.y),
    { id: "frag-pier-under", district: "crash-beach", where: "Under the cove pier", x: under.x, z: under.z, swim: true },
    frag("frag-sea-caves-shelf", null, "Sea-cave shelf", caves.x - m(3), caves.z - m(1.5), caves.y),
    frag("frag-north-cliffs", null, "North cliff shelf", cliffs.x, cliffs.z - m(1), cliffs.y),
    frag("frag-lighthouse-top", "lighthouse", "Lighthouse top", light.x + m(2.2), light.z + m(1), topOf(light)),
    frag("frag-crane-cab", "container-yard", "Crane cab", cab.x - m(2.3), cab.z - m(2), cab.y),
    frag("frag-gantry-top", "launch-plaza", "Gantry top", gantry.x + m(2.5), gantry.z - m(2.5), topOf(gantry)),
    frag("frag-catwalk", "pump-station", "Pump Station catwalk", m(-125), (catwalk.area as { maxZ: number }).maxZ - m(1.5), catwalk.y),
    frag("frag-container-north", "container-yard", "High container stack", north.x + m(4), north.z + m(1), topOf(north)),
    frag("frag-container-low", "container-yard", "Container stack by the avenue", low.x - m(2), low.z - m(1), topOf(low)),
    climb("frag-hut-porch", "crash-beach:hut-3", "crash-beach", "Hut porch"),
    climb("frag-lifeguard", "crash-beach:lifeguard-2", "crash-beach", "Lifeguard tower"),
    climb("frag-motor-tower", "motor-pool:tower-1", "motor-pool", "Control tower top"),
    frag("frag-hangar-roof", "motor-pool", "Hangar roof", hangar.x + m(3), hangar.z + m(2), topOf(hangar)),
    climb("frag-launch-tower", "launch-plaza:tower-1", "launch-plaza", "Launch tower top"),
    frag("frag-blast-wall", "launch-plaza", "Top of the Blast Gate wall", wall.x - m(8), wall.z, topOf(wall)),
    climb("frag-westbay-lifeguard", "wild:lifeguard-1", null, "West Bay lifeguard tower"),
  ];
}

function ch1Logs(ctx: Ch1ObjectContext): LogDef[] {
  const log = (id: string, district: D, x: number, z: number, title: string, o: Partial<LogDef> = {}): LogDef => ({ id, district, x: m(x), z: m(z), title, ...o });
  const cab = byId(ctx.traversal.decks, "crane-cab-deck");
  const catwalk = byId(ctx.traversal.decks, "pump-catwalk");
  return [
    log("log-crash-pod", "crash-beach", 315.8, 361.8, "Tape in the ice"),
    log("log-mechanic", "motor-pool", 286.2, 62, "The mechanic's note", { key: CH1_MOTOR_POOL_KEY }),
    log("log-crane-operator", "container-yard", 94, 253, "Crane operator, last shift", { y: cab.y }),
    log("log-crew-square", "crew-quarters", 62, -44.5, "Village notice board"),
    log("log-signal-tech", "signal-hill", -248.2, -26, "Relay technician"),
    log("log-pump-engineer", "pump-station", -125, -215, "Pump engineer's log", { y: catwalk.y }),
    log("log-blast-hangar", "launch-plaza", -27.6, -280, "Launch control, hangar 1"),
    log("log-rocket-dock", "launch-plaza", 0, -327.5, "Rocket Dock foreman"),
    log("log-lighthouse-keeper", "lighthouse", 318, -336.2, "The keeper's diary"),
    log("log-west-bay", null, -334, 110, "A fisher's tape"),
  ];
}

/* ------------------------------------------------------------------ the chapter's objects */

/** Chapter 1's world objects on its placed structures and traversal (the Undercroft's and the outposts' after the rest of each kind). */
export function ch1ObjectDefs(ctx: Ch1ObjectContext): ObjectDefs {
  const pillarW = find(ctx, "launch-plaza:gate-pillar-1");
  const pillarE = find(ctx, "launch-plaza:gate-pillar-2");
  const light = find(ctx, "lighthouse:lighthouse-1");
  const mast = find(ctx, "signal-hill:relay-mast-1");
  const pier = byId(ctx.piers, "cove-pier");
  const lights: LightDef[] = [
    { id: "floodlight-blast-gate-w", flag: CH1_FLAGS.floodlights, x: pillarW.x, y: topOf(pillarW), z: pillarW.z },
    { id: "floodlight-blast-gate-e", flag: CH1_FLAGS.floodlights, x: pillarE.x, y: topOf(pillarE), z: pillarE.z },
    { id: "lighthouse-lamp", flag: CH1_FLAGS.lighthouseLamp, x: light.x, y: topOf(light) + m(2), z: light.z },
    { id: "relay-mast-lights", flag: CH1_FLAGS.mastLights, x: mast.x, y: topOf(mast) + m(1), z: mast.z },
    { id: "pier-lights", flag: CH1_FLAGS.pierLights, x: pier.b.x, y: pier.b.y + m(3), z: pier.b.z },
  ];
  const u = undercroftObjects({ structures: ctx.structures, standY: ctx.standY });
  return {
    doors: [...ch1Doors(ctx), ...u.doors],
    levers: [...ch1Levers(ctx), ...u.levers],
    crates: ch1Crates(),
    barrels: [...ch1Barrels(), ...u.barrels],
    caches: ch1Caches(ctx),
    fragments: ch1Fragments(ctx),
    logs: [...ch1Logs(ctx), ...u.logs],
    specials: [...u.specials, ...outpostSpecials(ctx.traversal)],
    discoveries: u.discoveries,
    hints: u.hints,
    rules: [
      {
        id: "pipeline-vented",
        when: allOf(flagIs(CH1_FLAGS.valve1), flagIs(CH1_FLAGS.valve2), flagIs(CH1_FLAGS.valve3)),
        effects: [
          { kind: "setFlag", flag: CH1_FLAGS.vented },
          { kind: "message", text: "The pipeline is vented: the Blast Gate has pressure again." },
        ],
      },
      {
        id: "momo-flask",
        when: hasItem("caches", 8),
        effects: [
          { kind: "give", item: "maxFlasks", n: 1 },
          { kind: "give", item: "flasks", n: 1 },
          { kind: "message", text: "Momo's last cache: one more flask." },
        ],
      },
    ],
    liftPower: [{ lift: "lift-crane", flag: CH1_FLAGS.cranePower }, { lift: "lift-gantry", flag: CH1_FLAGS.dockwarden }, ...u.liftPower],
    lights: [...lights, ...u.lights],
  };
}
