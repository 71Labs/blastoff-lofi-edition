/**
 * The campaign, exported from the package as the `campaign` namespace: chapter
 * worlds built from control data on the open-world engine. Chapter 1, "The Silent Beacon", is a
 * ~1 x 1 km island (chapters/ch1): buildChapter1() gives its OpenWorld, districts, spawns,
 * beacons, structures and roads.
 *
 *   terrain-gen.ts   control data -> a Field (heights and ground classes)
 *   roads.ts         road splines, grade-limited profiles, corridors flattened into the field
 *   structures.ts    buildings, props and blocks placed and checked; their colliders
 *   world.ts         a chapter's world put together (and its hash)
 *   route.ts         where a body can be put down
 *   traversal.ts     ladders, ledges, ziplines, jump pads, lifts and their decks, resolved on a world
 *   sim.ts           the chapter's simulation: a world state stepped at 60 Hz (on foot, traversal,
 *                    vehicles: CAMPAIGN_VEHICLE_RULES, vehicleInReach; the trial tracker)
 *   trials.ts        timed courses of checkpoint rings (chapter 1: Nima's "Nine Lives")
 *   interactables.ts generic interactables: conditions, effects, items, flags, the 16 m point index, focus
 *   objects.ts       world objects: doors, levers, valves, crates, barrels, caches, fragments, logs,
 *                    beacons (their content resolved, their colliders, their tick)
 *   combat.ts        the player's kit (light combo, heavy, dodge, pressure, stamina, flask, Rally,
 *                    lock-on), the rules every fighter shares, hits both ways
 *   foes.ts          sentries and spotter drones: telegraph, active, recovery; nav paths; holding back
 *   encounters.ts    camps and road patrols: dormant, alert, engaged, cleared, reset; tokens; the leash
 *   bosses.ts        elites and bosses: the Bulwark, the Frosttusk, the Frostwarden (their records,
 *                    moves, telegraphs, seals and containers, feeds, the HUD's view)
 *   story.ts         the story layer: StoryEffect, resolveStory, the state (state.story), stepStory
 *   npcs.ts          the crew and other talk points: spots per quest stage, kinematic bodies, talk focus
 *   dialogue.ts      the dialogue node graph: conversations, lines, choices; state.dialogue
 *   quests.ts        the quests' stage machine: objectives, rewards, the tracker, compass, journal
 *   upgrades.ts      the workbench's upgrades (applied to the combat rules) and the staff's cosmetics
 *   fishing.ts       fishing: shoals, species, the cast, bite, hook and reel; the catch log
 *   side.ts          the side activities' state (trial bests and medals, catches, lore), tallies,
 *                    the journal's lore, trial views, the 100% tracker (completion: outposts and
 *                    secrets too)
 *   save.ts          saves, version 3 (version 2 read too)
 */
export * from "./terrain-gen";
export * from "./roads";
export * from "./structures";
export * from "./buildings";
export * from "./world";
export * from "./route";
export * from "./traversal";
export * from "./sim";
export * from "./trials";
export * from "./interactables";
export * from "./objects";
export * from "./save";
export * from "./combat";
export * from "./foes";
export * from "./encounters";
export * from "./bosses";
export * from "./story";
export * from "./npcs";
export * from "./dialogue";
export * from "./quests";
export * from "./upgrades";
export * from "./fishing";
export * from "./side";
export * from "./chapters/ch1/districts";
export * from "./chapters/ch1/spawns";
export { CH1_PIERS, ch1StructureDefs } from "./chapters/ch1/structures";
export { CH1_UNDERCROFT, CH1_UNDERCROFT_FLAGS, CH1_UNDERCROFT_IDS } from "./chapters/ch1/undercroft";
export { CH1_OUTPOSTS, type OutpostDef, crewFlagId, outpostFlag } from "./chapters/ch1/outposts";
export * from "./chapters/ch1/terrain";
export { ch1TraversalDefs } from "./chapters/ch1/traversal";
export { ch1TrialDefs, coastSprint, nineLives, pipelineRun, signalHillClimb } from "./chapters/ch1/trials";
export { CH1_SPECIES, ch1FishingDefs } from "./chapters/ch1/fishing";
export { CH1_LORE_IDS, ch1Lore } from "./chapters/ch1/lore";
export { CH1_FLAGS, CH1_MOTOR_POOL_KEY, ch1ObjectDefs } from "./chapters/ch1/interactables";
export { ch1EncounterDefs } from "./chapters/ch1/encounters";
export { CH1_STORY_FLAGS, ch1StoryDefs } from "./chapters/ch1/story";
export { CH1_BEACON_FLAG, CH1_COSMETICS, CH1_FISHING_FLAG, CH1_NINE_LIVES_PAR_TICKS, CH1_QUEST_IDS, CH1_SAFEHOUSE, CH1_STAFF_FLAG, CH1_TRIAL_IDS, CH1_TRIAL_MEDALS } from "./chapters/ch1/story-ids";
export { CH1_BOSS_FLAGS, CH1_DOCK_ARENA, CH1_DOCK_FLOOR, CH1_DOCKWARDEN_ENCOUNTER, CH1_HAULBACK_ENCOUNTER, CH1_YARD_ARENA, ch1BossDefs } from "./chapters/ch1/bosses";
