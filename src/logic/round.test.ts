import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import { createRound, stepRound } from "./round";

const TALLY = { deliveries: 2, popped: 7, score: 17 };

describe("round", () => {
  it("starts with the full time, playing", () => {
    const round = createRound();
    expect(round.timeLeft).toBe(CONFIG.round.seconds);
    expect(round.phase).toBe("playing");
    expect(round.result).toBeNull();
  });

  it("counts the time down", () => {
    const { round, events } = stepRound(createRound(), 1.5, TALLY);
    expect(round.timeLeft).toBeCloseTo(CONFIG.round.seconds - 1.5, 9);
    expect(round.phase).toBe("playing");
    expect(events).toEqual([]);
  });

  it("ends at 0 with the result and one event", () => {
    let round = createRound();
    let all: ReturnType<typeof stepRound>["events"] = [];
    for (let i = 0; i < CONFIG.round.seconds * 60 + 5; i += 1) {
      const stepped = stepRound(round, 1 / 60, TALLY);
      round = stepped.round;
      all = [...all, ...stepped.events];
    }
    expect(round.phase).toBe("ended");
    expect(round.timeLeft).toBe(0);
    expect(round.result).toEqual(TALLY);
    expect(all).toEqual([{ type: "roundEnded", result: TALLY }]);
  });

  it("never goes below 0 with a long step", () => {
    const { round, events } = stepRound(createRound(), 500, TALLY);
    expect(round.timeLeft).toBe(0);
    expect(round.phase).toBe("ended");
    expect(events).toHaveLength(1);
  });

  it("gives no change and no event after the end", () => {
    const ended = stepRound(createRound(), 61, TALLY).round;
    const after = stepRound(ended, 1, { deliveries: 9, popped: 9, score: 99 });
    expect(after.round).toBe(ended);
    expect(after.events).toEqual([]);
    expect(after.round.result).toEqual(TALLY);
  });
});
