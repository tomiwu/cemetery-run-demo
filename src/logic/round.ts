import { CONFIG } from "../config";

/** What a round gives at its end (PRD D4): the end screen shows it. */
export interface RoundResult {
  deliveries: number;
  popped: number;
  score: number;
}

export interface RoundEndedEvent {
  type: "roundEnded";
  result: RoundResult;
}

/** The 60 s round clock (PRD D4, D21). The time is the only end reason. */
export interface RoundState {
  /** Seconds left, from `CONFIG.round.seconds` down to 0. */
  timeLeft: number;
  phase: "playing" | "ended";
  /** The result, fixed at the end. Null while the round runs. */
  result: RoundResult | null;
}

export function createRound(): RoundState {
  return { timeLeft: CONFIG.round.seconds, phase: "playing", result: null };
}

/**
 * One step of the clock. `tally` is the count of this step. At 0 the round ends with it and sends
 * one `roundEnded` event. After the end the same state comes back and there are no events.
 */
export function stepRound(
  round: RoundState,
  dt: number,
  tally: RoundResult,
): { round: RoundState; events: RoundEndedEvent[] } {
  if (round.phase === "ended") {
    return { round, events: [] };
  }
  const timeLeft = Math.max(0, round.timeLeft - dt);
  if (timeLeft > 0) {
    return { round: { ...round, timeLeft }, events: [] };
  }
  const result = {
    deliveries: tally.deliveries,
    popped: tally.popped,
    score: tally.score,
  };
  return {
    round: { timeLeft: 0, phase: "ended", result },
    events: [{ type: "roundEnded", result }],
  };
}
