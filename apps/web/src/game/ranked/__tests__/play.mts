/** Matches as the browser plays them: the real loops, on a made-up clock. */
import { BUTTON } from "@lofi/game-core";
import { MatchLoop } from "../../session/match-loop";
import { newBattle, playerSquad } from "../../session/battle-setup";
import type { BattleResult, Lineup } from "../../contracts";
import { RoyaleLoop } from "../../royale/session/royale-loop";

export const LINEUP: Lineup = ["lofi", "pema", "tashi"];
/** A small generator of its own, so the pins don't move with the engine's. */
const randomOf = (seed: number) => () => ((seed = (seed * 48_271) % 0x7fffffff) - 1) / 0x7ffffffe;

/** A whole 3v3 with someone mashing everything, frames landing between ticks as they do. */
export function playBattle(seed: number, opponent: string) {
  const setup = newBattle(playerSquad(LINEUP)!, opponent, seed);
  let result: BattleResult | null = null;
  const loop = new MatchLoop({ setup, introSeconds: 0, outroSeconds: 0.1, sinks: { hud: () => {}, event: () => {}, finished: (done) => (result = done) } });
  const random = randomOf(seed);
  for (let now = 0; !result && now < 200_000; now += 7 + random() * 20) {
    // The first second is played without touching anything.
    if (now > 1_000) {
      const buttons = (random() < 0.3 ? BUTTON.fire : 0) | (random() < 0.5 ? BUTTON.sprint : 0) | (random() < 0.03 ? BUTTON.dash : 0) | (random() < 0.03 ? BUTTON.jump : 0) | (random() < 0.01 ? BUTTON.switch : 0);
      loop.setInput({ moveX: Math.round(random() * 254 - 127), moveZ: Math.round(random() * 254 - 127), aim: Math.floor(random() * 256), buttons, ...(random() < 0.01 ? { ability: 1 + Math.floor(random() * 3) } : {}) });
      if (random() < 0.005) loop.command("rush");
    }
    loop.advance(now);
  }
  const done = result as BattleResult | null;
  if (!done) throw new Error("the battle never ended");
  const knockouts = done.stats.filter((agent) => agent.team === 0).reduce((sum, agent) => sum + agent.knockdowns, 0);
  return { loop, setup, claim: { place: done.playerWon ? 1 : 2, knockouts, ticks: loop.state.tick }, sent: { lineup: LINEUP, strategy: setup.squads[0].strategy, opponent } };
}

/** A whole Royale, played by a bot in your place until you're out or have won. */
export function playRoyale(seed: number, drop: number | null) {
  const loop = new RoyaleLoop({ seed, drop });
  loop.setAutopilot("hard");
  loop.start();
  while (loop.status === "live" && loop.player.stage !== "out") loop.fastForward(1);
  return { loop, claim: { place: loop.player.placement!, knockouts: loop.player.knockouts, ticks: loop.state.tick } };
}
