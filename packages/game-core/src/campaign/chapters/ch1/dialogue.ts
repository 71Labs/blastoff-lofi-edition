/**
 * Chapter 1, "The Silent Beacon": what the crew says (campaign/dialogue.ts runs it). Each talk
 * point's conversations are in the order they're tried: the first whose condition holds (and that
 * isn't a spent `once` one) is the one you get, so the ones for a quest's stage come first and an
 * idle line last. Warm, short lines (at most 140 characters); the crew are friends, never the joke.
 *
 *   pod         the staff and Pema's radio call ("Stay away from the rocket. Find us first.")
 *   drift    before and after the boardwalk; the way north; his spare rod and the fishing
 *   juniper       the roadblock behind you; Signal Hill; her three driving trials
 *   pema        on the mast: the relay and the Frostwarden, a choice about the feed; at the
 *               safehouse; inside the Blast Gate; after the beacon; the beacon network; the
 *               outposts (offered once the network is under way)
 *   boulder      the safehouse, the two feeds, the workbench; the fragments decoded at 8, 16, 24
 *               (each in the journal: chapters/ch1/lore.ts)
 *   momo  his paw caches (a choice to take them on); once they're found, a hint at his
 *               golden tin (the Undercroft)
 *   flint      the yard and the Frosttusk (a choice to take it on)
 *   nima      Nine Lives (a choice to run it)
 *   tashi        the beacon restored, and his recorded message; the chapter's end
 *
 * A side activity's report and tips come after every conversation a main beat needs with the same
 * crew member, so a main beat's briefing always wins.
 */
import { type Condition, allOf, flagIs, notC, questAt, questIsDone } from "../../interactables";
import type { ConversationDef, DialogueChoiceDef, DialogueLineDef, LineVia } from "../../dialogue";
import type { StoryEffect } from "../../story";
import { CH1_BEACON_FLAG, CH1_FISHING_FLAG, CH1_QUEST_IDS as Q, CH1_STAFF_FLAG } from "./story-ids";
import { CH1_UNDERCROFT_FLAGS } from "./undercroft";

/** At stage k (0-based) of a quest, not past it. */
const atStage = (quest: string, k: number): Condition => allOf(questAt(quest, k + 1), notC(questAt(quest, k + 2)));
const active = (quest: string): Condition => allOf(questAt(quest, 1), notC(questIsDone(quest)));
const notStarted = (quest: string): Condition => notC(questAt(quest, 1));

interface LineExtra {
  id?: string;
  via?: LineVia;
  next?: string | null;
  choices?: DialogueChoiceDef[];
  requires?: Condition;
  effects?: StoryEffect[];
}

function say(speaker: string, text: string, o: LineExtra = {}): DialogueLineDef {
  return { speaker, text, ...o };
}

const radio = (text: string, o: LineExtra = {}): DialogueLineDef => say("pema", text, { via: "radio", ...o });
const tashi = (text: string, o: LineExtra = {}): DialogueLineDef => say("tashi", text, { via: "recording", ...o });

function conv(id: string, withId: string | null, when: Condition | null, lines: DialogueLineDef[], once = false): ConversationDef {
  const c: ConversationDef = { id, with: withId, lines };
  if (when) c.when = when;
  if (once) c.once = true;
  return c;
}

export function ch1Conversations(): ConversationDef[] {
  return [
    /* ---------------------------------------------------------------- the ice: the staff, Pema's call */
    conv("pod-staff", "pod", flagIs(CH1_STAFF_FLAG, false), [
      say("lofi", "Brr. Okay. The ice is in pieces, I'm in one. Mostly."),
      say("lofi", "And there's my staff, still frozen in. Come here, you.", { effects: [{ kind: "setFlag", flag: CH1_STAFF_FLAG }] }),
      radio("Lofi? It's Pema. If you can hear this: stay away from the rocket. Find us first."),
      say("lofi", "Pema! I hear you. Where is everyone?"),
      radio("Scattered. When the beacon died, the ice woke up. Climb something tall and get your bearings."),
      radio("Drift's on the cove pier. And watch the boardwalk: something's patrolling it."),
      say("lofi", "Climb, look, angry ice, Drift. On it."),
    ]),

    /* ---------------------------------------------------------------- Drift */
    conv("chow-way-north", "drift", atStage(Q.arrival, 3), [
      say("drift", "Lofi! You're up! I heard the ice crack and nearly dropped my rod in the cove."),
      say("lofi", "Good to see you. The boardwalk's clear, by the way. Those golems were not friendly."),
      say("drift", "They've been up and about since the beacon went dark. Grumpy big ice cubes."),
      say("drift", "Juniper's holed up at the Motor Pool with the cars. Grab the sports car by the huts and head north."),
      say("drift", "Mind the Coast Road. They've built a roadblock. Drive round it, or straight through it."),
      say("lofi", "Straight through sounds faster."),
      say("drift", "That's the spirit. I'll keep the fish company."),
    ]),
    conv("chow-early", "drift", notC(questAt(Q.arrival, 4)), [
      say("drift", "Lofi! Hey! Those golems on the boardwalk keep scaring the fish. Sort them out and come back?"),
    ]),
    conv("chow-fish-report", "drift", atStage(Q.fishing, 2), [
      say("drift", "All six! Even a Sunfin? I've only seen two of those in my whole life."),
      say("drift", "Here, my Gold Fin wrap. My granddad gave it to me. Now it's yours. Don't drop it in the cove."),
    ]),
    conv("chow-fish-tips", "drift", active(Q.fishing), [
      say("drift", "When it bites, press to hook it. Then hold to reel, and let go when the line goes tight."),
      say("drift", "The big ones live far out: the reef, the sea stacks, the caves. Take the boat by the pier."),
    ]),
    conv("chow-fish-offer", "drift", allOf(notStarted(Q.fishing), questIsDone(Q.arrival)), [
      say("drift", "You ever fish, Lofi? Six kinds in these waters, and I've caught every one."),
      say("drift", "I've got a spare rod. Want to give it a go?", {
        choices: [
          { text: "Show me.", next: "go", effects: [{ kind: "setFlag", flag: CH1_FISHING_FLAG }, { kind: "startQuest", quest: Q.fishing }] },
          { text: "Maybe later.", next: "later" },
        ],
      }),
      say("drift", "Cast where the water ripples. Off the pier is fine to start. The boat takes you to the rest.", { id: "go", next: null }),
      say("drift", "The fish will wait. They're very patient. It's their best quality.", { id: "later" }),
    ]),
    conv("chow-after", "drift", questIsDone(Q.beacon), [say("drift", "The beacon's back! Even the fish look pleased about it.")]),
    conv("chow-idle", "drift", null, [say("drift", "Cove's quiet today. The fish don't mind the blackout one bit.")]),

    /* ---------------------------------------------------------------- Juniper */
    conv("juniper-hill", "juniper", atStage(Q.wheels, 1), [
      say("juniper", "Heard you coming a mile off. Nice driving. Mostly."),
      say("lofi", "Juniper! The roadblock had opinions."),
      say("juniper", "So do I. The relay on Signal Hill is pushing power to something big at the Rocket Dock."),
      say("juniper", "Pema's up the mast trying to read it. Take the switchbacks west. The hill road's steep, so keep it in gear."),
      say("lofi", "Signal Hill. Got it."),
      say("juniper", "And bring the car back in one piece. Any piece, honestly."),
    ]),
    conv("juniper-trials-report", "juniper", atStage(Q.trials, 2), [
      say("juniper", "Three golds. I watched the last one from the hangar roof. You took that hairpin on two wheels."),
      say("lofi", "Three wheels, at least. Mostly."),
      say("juniper", "I painted you a racing stripe. For the staff. It won't make you faster, but it'll look faster."),
    ]),
    conv("juniper-trials-coach", "juniper", active(Q.trials), [
      say("juniper", "Stop in the start ring and press Interact. Get out, or wander off the road, and the clock starts over."),
      say("juniper", "The Pipeline run wants an SUV or a pickup. There's a pickup waiting at the Pump Station."),
    ]),
    conv("juniper-trials-offer", "juniper", allOf(notStarted(Q.trials), questIsDone(Q.wheels)), [
      say("juniper", "Not bad behind the wheel. Want to try it against the clock?"),
      say("juniper", "I set three courses: the Coast Road, the Pipeline Track and the Signal Hill switchbacks.", {
        choices: [
          { text: "Let's race.", next: "go", effects: [{ kind: "startQuest", quest: Q.trials }] },
          { text: "Another time.", next: "later" },
        ],
      }),
      say("juniper", "Stop in a start ring at the wheel and press Interact. Beat my times for gold.", { id: "go", next: null }),
      say("juniper", "The cars aren't going anywhere. Not without you, anyway.", { id: "later" }),
    ]),
    conv("juniper-after", "juniper", questIsDone(Q.beacon), [say("juniper", "Beacon's lit, cars are fuelled. Wherever Tashi went, we can drive there.")]),
    conv("juniper-idle", "juniper", null, [say("juniper", "Every car here runs. Every car here also rattles. I call that character.")]),

    /* ---------------------------------------------------------------- Pema */
    conv("pema-relay", "pema", atStage(Q.signal, 1), [
      say("pema", "You climbed the whole mast? I'd hug you, but this ring is very small."),
      say("lofi", "Pema. You said stay away from the rocket. Why?"),
      say("pema", "The beacon sent a second signal and the whole network shut down. This relay carries the cold to the Frostwarden."),
      say("pema", "That's the giant in the ice crown, down in the Rocket Dock. The relay keeps his armour frozen solid."),
      say("pema", "The feed lever's up top. Cut it and he's softer. Or don't, if you like a real fight.", {
        choices: [
          { text: "I'll cut it.", next: "cut" },
          { text: "I'll leave it running.", next: "leave" },
        ],
      }),
      say("pema", "Smart. Hold the lever until it clunks.", { id: "cut", next: "zip" }),
      say("pema", "Bold. Beat him at full power and nobody will ever let you forget it.", { id: "leave", next: "zip" }),
      say("pema", "Either way, take the zipline down to the Crew Quarters. Boulder has a safehouse there.", { id: "zip" }),
    ]),
    conv("pema-mast", "pema", atStage(Q.signal, 2), [say("pema", "The Crew Quarters line is on the east side of the ring. Hold on tight, it's a long way down.")]),
    conv("pema-early", "pema", notC(questAt(Q.signal, 1)), [
      say("pema", "Lofi! You found me early. I'm still reading the relay. Check in with Juniper at the Motor Pool?"),
    ]),
    conv("pema-gate", "pema", atStage(Q.gate, 0), [
      say("pema", "You made it through the gate. I came the long way. Through a hedge."),
      say("pema", "The dock's dark. Throw the floodlights on the east lookout so we can see what we're walking into."),
      say("pema", "Then take the pad onto the east wall. You'll see the whole dock from up there."),
      say("lofi", "Lights, then a look. Then the big guy."),
      say("pema", "Light the beacon by the gate too. If he knocks you flat, you'll wake up here, not back at the cove."),
    ]),
    conv("pema-dock", "pema", allOf(questAt(Q.gate, 2), notC(questIsDone(Q.dockwarden))), [
      say("pema", "Watch his arm. When it winds back, get clear or dodge through. When he's tired, hit him."),
    ]),
    conv("pema-gantry", "pema", atStage(Q.beacon, 0), [say("pema", "You did it! The gantry lift has power now. Go on, the beacon's waiting.")]),
    conv("pema-network-report", "pema", atStage(Q.network, 1), [
      say("pema", "All six! Hear that hum? Every beacon on the island is talking to the others again."),
      say("pema", "I packed you an extra flask. You've earned it, and you'll want it where we're going."),
    ]),
    conv("pema-outposts-report", "pema", atStage(Q.outposts, 1), [
      say("pema", "Five flags! I can see every one of them from the network. The island's ours again."),
      say("pema", "I sewed you a staff wrap in crew colours. Wear it loud."),
    ]),
    conv("pema-outposts-offer", "pema", allOf(notStarted(Q.outposts), questAt(Q.network, 1)), [
      say("pema", "The beacons show me five places the Deep Freeze still holds. Old outposts, all iced over."),
      say("pema", "Clear each and raise our flag there? Every flag is one more corner the network can see.", {
        choices: [
          { text: "I'll raise them.", next: "go", effects: [{ kind: "startQuest", quest: Q.outposts }] },
          { text: "Not yet.", next: "later" },
        ],
      }),
      say("pema", "Lighthouse yard, the sea stacks, West Bay, the airstrip fence and the back road behind Signal Hill.", { id: "go", next: null }),
      say("pema", "They're not going anywhere. Neither are the flags.", { id: "later" }),
    ]),
    conv("pema-network-hint", "pema", active(Q.network), [say("pema", "Each beacon you light is a place to rest and travel to. Six on the island. Find them all.")]),
    conv("pema-network-offer", "pema", allOf(notStarted(Q.network), questAt(Q.safehouse, 1)), [
      say("pema", "The beacons were a network once. Light one and it calls to the others."),
      say("pema", "Light all six for me? I want to hear the whole island again.", {
        choices: [
          { text: "I'll light them.", next: "go", effects: [{ kind: "startQuest", quest: Q.network }] },
          { text: "Later.", next: "later" },
        ],
      }),
      say("pema", "Thank you. Rest at each one, too. They remember where you've been.", { id: "go", next: null }),
      say("pema", "No rush. They've been dark a while. They can wait a little longer.", { id: "later" }),
    ]),
    conv("pema-outposts-hint", "pema", active(Q.outposts), [say("pema", "Break the ice up first, then hold the flag's rope until it's up. The supply tin under it is yours.")]),
    conv("pema-after", "pema", questIsDone(Q.beacon), [
      say("pema", "The beacon's gold again. You did that."),
      say("pema", "Tashi's message said Lantern Market. Rest up first. Then we go and find him."),
    ]),
    conv("pema-safehouse", "pema", null, [say("pema", "Two feeds, two plugs to pull: the relay and the pipeline. Or keep them and show off.")]),

    /* ---------------------------------------------------------------- Boulder */
    conv("boulder-safehouse", "boulder", atStage(Q.safehouse, 0), [
      say("boulder", "Lofi. Come in, wipe your feet. Mind the cables, they're load-bearing."),
      say("lofi", "Boulder. Pema said you'd have answers."),
      say("boulder", "Some. The beacon wasn't only a light. Its warmth kept the old ice asleep. Then it said something new."),
      say("boulder", "The Frostwarden draws on two feeds: Pema's relay and the Pump Station's pipeline. Cut them and he's softer."),
      say("boulder", "The workbench is by the door. Bring scrap and it'll make that staff hit harder."),
      say("boulder", "And bring me any signal fragments you find. I want to hear what the beacon was saying.", { effects: [{ kind: "startQuest", quest: Q.fragments }] }),
    ]),
    conv("boulder-bench", "boulder", atStage(Q.safehouse, 1), [say("boulder", "The workbench is right there. It doesn't bite. Usually.")]),
    conv("boulder-pump", "boulder", active(Q.pressure), [
      say("boulder", "The pumps are south-west, along the pipeline track. A Bulwark guards them."),
      say("boulder", "Its guard stops light hits. Break it with a heavy, or get behind it."),
    ]),
    conv("boulder-frag8", "boulder", atStage(Q.fragments, 1), [
      say("boulder", "Eight fragments! Let me tune these... There. It's a list. Names of the crew."),
      say("boulder", "The beacon wasn't calling for help. It was counting us. Bring me more."),
      say("boulder", "I've written it up in your journal. Read it twice. It gets stranger."),
    ]),
    conv("boulder-frag16", "boulder", atStage(Q.fragments, 3), [
      say("boulder", "Sixteen. The second signal isn't a fault. Someone sent it, from somewhere below Lantern Market."),
      say("boulder", "Whoever it was, they knew the shutdown codes. Keep looking."),
      say("boulder", "That's in your journal too. Whoever sent it sounded kind. That's the odd part."),
    ]),
    conv("boulder-frag24", "boulder", atStage(Q.fragments, 5), [
      say("boulder", "All twenty-four. The last part is a warning: the rocket's core is overheating. The ice is keeping it cold."),
      say("boulder", "So the ice wasn't stealing our heat. It was protecting us. Huh."),
      say("boulder", "I tuned a staff wrap to the signal. It hums. It's yours."),
      say("boulder", "The whole of it is in your journal now. Tashi's name is all over it."),
    ]),
    conv("boulder-idle", "boulder", null, [say("boulder", "Fragments glow cyan. Look high: masts, roofs, the tops of things.")]),

    /* ---------------------------------------------------------------- Momo */
    conv("bread-offer", "momo", notStarted(Q.caches), [
      say("momo", "Lofi! Fresh out of the ice. Want a dumpling? It's a bit cold. Everything is, since the blackout."),
      say("lofi", "Momo. You're always where the food is."),
      say("momo", "I hid supply tins all over this island before the shutdown. Eight of them, a paw on every lid."),
      say("momo", "Find them and keep what's inside. Find all eight and you'll carry an extra flask.", {
        choices: [
          { text: "I'll find them.", next: "go", effects: [{ kind: "startQuest", quest: Q.caches }] },
          { text: "Maybe later.", next: "later" },
        ],
      }),
      say("momo", "Start with the Motor Pool alley, behind the gates. I always start with the alley.", { id: "go", next: null }),
      say("momo", "They've waited this long. They'll wait a bit more.", { id: "later" }),
    ]),
    conv("bread-report", "momo", atStage(Q.caches, 2), [
      say("momo", "All eight! You've got my routes in your head now. That's a lot of knowledge for one head."),
      say("momo", "Here, I stencilled a paw on a staff wrap. It's lucky. Probably."),
    ]),
    conv("bread-hunt", "momo", active(Q.caches), [say("momo", "You'll know my tins by the paw. The high ones are worth the climb.")]),
    conv("bread-golden", "momo", allOf(questIsDone(Q.caches), flagIs(CH1_UNDERCROFT_FLAGS.tin, false)), [
      say("momo", "There's one tin I never told you about. A golden lid. My best dumpling money."),
      say("momo", "I hid it where the sea goes in under the plaza. Fuel drums open more than fuel tanks, you know."),
    ]),
    conv("bread-idle", "momo", null, [say("momo", "When the market opens again, the first steamer's on me.")]),

    /* ---------------------------------------------------------------- Flint */
    conv("flint-offer", "flint", notStarted(Q.yard), [
      say("flint", "Careful. The yard's crawling with golems, and the Frosttusk is stamping about on the south apron."),
      say("lofi", "Flint! What's a Frosttusk?"),
      say("flint", "A mammoth, all ice. It throws boulders at whoever stands still. So don't stand still."),
      say("flint", "Clear the camp and stop the Frosttusk, and I'll show you how to put a real edge on that staff.", {
        choices: [
          { text: "I'll clear it.", next: "go", effects: [{ kind: "startQuest", quest: Q.yard }] },
          { text: "Not yet.", next: "later" },
        ],
      }),
      say("flint", "When it overheats, its back glows. That's your moment. Hit it with everything.", { id: "go", next: null }),
      say("flint", "I'll be here. Counting containers. There are a lot of them.", { id: "later" }),
    ]),
    conv("flint-report", "flint", atStage(Q.yard, 2), [
      say("flint", "The yard's quiet. First time in days. Thank you."),
      say("flint", "Tell the workbench I said yes: the staff's top tier is yours. And take this wrap, in yard colours."),
      say("flint", "I'll head to the safehouse. Boulder could use a hand with the heavy lifting."),
    ]),
    conv("flint-fight", "flint", active(Q.yard), [say("flint", "Watch the circles on the ground. That's where the boulders land.")]),
    conv("flint-idle", "flint", null, [say("flint", "Lifting things for Boulder. It's nice to lift things that don't fight back.")]),

    /* ---------------------------------------------------------------- Nima */
    conv("nima-offer", "nima", notStarted(Q.nineLives), [
      say("nima", "Nine rings, one crane, a zipline to the cove. I call it Nine Lives."),
      say("nima", "Start at the marker: pads, a ledge, the crane, then the line. Fancy a run?", {
        choices: [
          { text: "Let's go.", next: "go", effects: [{ kind: "startQuest", quest: Q.nineLives }] },
          { text: "Not now.", next: "later" },
        ],
      }),
      say("nima", "The clock starts at the marker. Beat 1:20 and I'll be impressed. Out loud.", { id: "go", next: null }),
      say("nima", "The crane's not going anywhere. Neither am I.", { id: "later" }),
    ]),
    conv("nima-report", "nima", atStage(Q.nineLives, 2), [
      say("nima", "Under 1:20! That's a proper Nine Lives run."),
      say("nima", "You climb like the island owes you money. Here, something for the road."),
    ]),
    conv("nima-coach", "nima", active(Q.nineLives), [say("nima", "The pads do the work. The ledge is where you lose time: shimmy fast, climb early.")]),
    conv("nima-idle", "nima", null, [say("nima", "Want to go again? The clock never gets bored.")]),

    /* ---------------------------------------------------------------- the beacon, and Tashi's message */
    conv("tashi-beacon", "tashi", flagIs(CH1_BEACON_FLAG, false), [
      say("lofi", "Gantry top. Beacon controls. Right, beacon. Let's try this again."),
      say("lofi", "Power in, signal clear... restore.", { effects: [{ kind: "setFlag", flag: CH1_BEACON_FLAG }] }),
      tashi("If you're hearing this, the beacon's back. Good. That means somebody made it up here."),
      tashi("It's Tashi. The launch wasn't stopped by accident. The ice was keeping something cold."),
      tashi("I'm going to Lantern Market to find out who sent the second signal. If the crew's with you, follow me."),
      tashi("And whoever you are: thank you. Keep the light on."),
      say("lofi", "Hold on, Tashi. We're coming."),
    ]),
    conv("tashi-replay", "tashi", null, [tashi("Keep the light on. I'll see you at the market.")]),
  ];
}
