/** What the front page says about the game. Keep it true: the numbers are the engine's own. */
import type { IconName } from "../components/Icon";
import type { ClipName } from "./clips-manifest";

export interface Shot {
  clip: ClipName;
  alt: string;
  name: string;
  line: string;
}

/** The island in four clips, all filmed in the game. */
export const ISLAND_SHOTS: readonly Shot[] = [
  { clip: "drive", alt: "An orange sports car speeding down the coast road between snowy pines", name: "Take any car", line: "Sports, muscle, SUV, pickup or a six-wheel truck. If it’s parked, it’s yours." },
  { clip: "boat", alt: "Lofi steering a small boat across clear blue water", name: "Go out on the water", line: "Boats wait at the cove and by the sea caves. Six kinds of fish are down there, one of them gold." },
  { clip: "fight", alt: "Lofi knocking back an ice golem beside a string of prayer flags", name: "Fight up close", line: "Strike, dodge, lock on and rally. Every hit you land builds towards the big one." },
  { clip: "view", alt: "Lofi riding a zip line off Signal Hill, high over the snowy island", name: "Climb to the top", line: "Ladders, ledges, zip lines and jump pads, all the way up Signal Hill." },
];

export const PLACES: readonly { name: string; line: string }[] = [
  { name: "Thaw Cove", line: "Where the ice let him go. Fishing huts, a pier and the first golems." },
  { name: "Motor Pool", line: "Hangars, fuel and a row of parked cars." },
  { name: "Container Yard", line: "Stacks to climb under a crane, and something very big between them." },
  { name: "Crew Quarters", line: "The family’s village, right in the middle." },
  { name: "Signal Hill", line: "The highest point, with the relay mast on top." },
  { name: "Pump Station", line: "Valves, steam and a Bulwark on guard." },
  { name: "Lighthouse", line: "Rocky shore and sea stacks at the island’s far corner." },
  { name: "Launch Plaza", line: "The Blast Gate, the Rocket Dock and a rocket that never left." },
];

export const TO_FIND: readonly { count: number; what: string }[] = [
  { count: 6, what: "beacons to light and travel between" },
  { count: 24, what: "pieces of a broken signal" },
  { count: 8, what: "of Momo’s hidden tins" },
  { count: 5, what: "golem outposts to clear" },
  { count: 4, what: "trials against the clock" },
  { count: 11, what: "looks for your staff" },
];

export const MATCH: readonly { icon: IconName; name: string; line: string }[] = [
  { icon: "fuel-cell", name: "Grab fuel", line: "Carry up to three cells. A full pack slows you down." },
  { icon: "deposit", name: "Bring it home", line: "Stand at your own rocket for a second to load each cell." },
  { icon: "rocket", name: "Fill the rocket", line: "First to 20 wins. If nobody gets there in ninety seconds, the fuller rocket does." },
];

export const ABILITIES = [
  { kind: "fly", name: "Fly", line: "Three seconds in the air, over everyone’s heads. Three a match." },
  { kind: "magnet", name: "Magnet", line: "Loose fuel comes to you for six seconds. Two a match." },
  { kind: "freeze", name: "Freeze", line: "Rivals near you stop dead for three seconds. Two a match." },
] as const;

export const ORDERS: readonly { icon: IconName; name: string; line: string }[] = [
  { icon: "cmd-rush", name: "Rush", line: "Whoever’s carrying fuel runs it home." },
  { icon: "cmd-regroup", name: "Regroup", line: "Your carriers get a shield that blocks hits." },
  { icon: "cmd-defend", name: "Defend", line: "Your guards go after rivals who are carrying." },
];

export const ROYALE = [
  { icon: "fly", name: "Pick your landing", line: "Tap the map before the drop, then steer on the way down." },
  { icon: "gun", name: "Find a better gun", line: "Everyone lands with a Popper. Four more kinds are lying around, and you can carry three." },
  { icon: "freeze", name: "Stay out of the blizzard", line: "It closes in all match. Get inside the white circle, on foot or in a car." },
] as const;

export const LEVELS = { easy: "Easy", normal: "Medium", hard: "Hard" } as const;

/** Who woke up with him: the big two, then the ones you meet every day. */
export const BOSSES: readonly Shot[] = [
  { clip: "frosttusk", alt: "Frosttusk, a mammoth made of ice, towering over the Container Yard", name: "Frosttusk", line: "Ten thousand winters old and still angry. The Container Yard is his now." },
  { clip: "frostwarden", alt: "The Frostwarden, a crowned giant of ice, standing in front of the rocket", name: "The Frostwarden", line: "King of the Deep Freeze. He stands between you and the rocket." },
];

export const FOES: readonly Shot[] = [
  { clip: "golem", alt: "An ice golem with glowing red eyes", name: "Ice golem", line: "Holds still before it swings. Dodge, then hit it while it recovers." },
  { clip: "wisp", alt: "A spiked block of ice with one red eye, floating", name: "Frost wisp", line: "Fires at where you’re standing, so don’t be there. It dips to recharge: get it then." },
  { clip: "bulwark", alt: "A golem behind a thick wall of ice", name: "Bulwark", line: "All ice at the front. Break its guard with a heavy strike, or get behind it." },
];

export const CONTROLS: readonly { mode: string; keys: readonly [keys: readonly string[], does: string][] }[] = [
  {
    mode: "On the island",
    keys: [
      [["W", "A", "S", "D"], "Move or drive"],
      [["Shift"], "Sprint or boost"],
      [["Space"], "Jump"],
      [["E"], "Use, grab, ride or talk"],
      [["Click"], "Strike (hold for a heavy one)"],
      [["Q"], "Dodge"],
      [["Tab"], "Lock on"],
      [["F"], "Rally"],
      [["R"], "Drink a flask"],
      [["M"], "Open the map"],
    ],
  },
  {
    mode: "In a 3v3",
    keys: [
      [["W", "A", "S", "D"], "Move"],
      [["Shift"], "Sprint"],
      [["Space"], "Jump"],
      [["C"], "Dash"],
      [["Click"], "Pulse a rival"],
      [["F"], "Fly"],
      [["E"], "Magnet"],
      [["Q"], "Freeze"],
      [["1", "2", "3"], "Rush, regroup or defend"],
      [["Tab"], "Switch yeti"],
      [["Esc"], "Pause"],
    ],
  },
  {
    mode: "In the Royale",
    keys: [
      [["W", "A", "S", "D"], "Move or drive"],
      [["Shift"], "Sprint"],
      [["Space"], "Jump"],
      [["Click"], "Shoot"],
      [["Right click"], "Aim"],
      [["E"], "Take a gun, get in or out"],
      [["R"], "Reload"],
      [["1", "2", "3"], "Switch gun"],
      [["F"], "Fly"],
      [["C"], "Magnet"],
      [["Q"], "Freeze"],
      [["M"], "Open the map"],
      [["Esc"], "Pause"],
    ],
  },
];

export const QUESTIONS: readonly { ask: string; answer: string }[] = [
  { ask: "Do I need to install anything?", answer: "No. It runs in your browser. On a phone you can add it to your home screen to play full screen." },
  { ask: "Will it run on my phone?", answer: "Yes. Hold it sideways and play with two thumbs. The game picks graphics that suit your phone, and you can change them in the pause menu." },
  { ask: "Do I need a wallet or an account?", answer: "No. Pick a mode and you’re in." },
  { ask: "Can I use a controller?", answer: "Yes. PlayStation, Xbox and Switch controllers all work, with rumble where the browser allows it. Connect one and press a button." },
  { ask: "Is my island saved?", answer: "Yes, as you play, on the device you’re using. Sign in and it follows you to your other ones." },
  { ask: "Who do I play against in a 3v3?", answer: "Four rival crews the computer runs, from the Snow Pups to Frostbite. Your two crewmates play themselves and follow your orders." },
  { ask: "Is this an official Lofi game?", answer: "No. Fans made it, because they wanted to know what he did next." },
];
