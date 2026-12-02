import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import {
  createQualityController,
  firstLevel,
  levelSettings,
  pixelRatioFor,
} from "./quality";

/** Feed `seconds` of frames at `fps`. Returns the changes: [time, level]. */
function run(
  controller: ReturnType<typeof createQualityController>,
  from: number,
  seconds: number,
  fps: number,
): { end: number; changes: [number, string][] } {
  const step = 1 / fps;
  const changes: [number, string][] = [];
  let time = from;
  const end = from + seconds;
  while (time < end - 1e-9) {
    time += step;
    const change = controller.sample(step, time);
    if (change !== null) {
      changes.push([Math.round(time * 100) / 100, change]);
    }
  }
  return { end: time, changes };
}

describe("firstLevel", () => {
  it("starts at high on a strong device", () => {
    expect(firstLevel(8)).toBe("high");
    expect(firstLevel(CONFIG.quality.lowCoreCount + 1)).toBe("high");
  });
  it("starts at medium on a device with 4 cores or fewer", () => {
    expect(firstLevel(4)).toBe("medium");
    expect(firstLevel(2)).toBe("medium");
  });
  it("starts at high when the core count is unknown", () => {
    expect(firstLevel(undefined)).toBe("high");
  });
});

describe("levelSettings and pixelRatioFor", () => {
  it("high: ratio up to 2, shadow map 1024, PCF shadows", () => {
    const high = levelSettings("high");
    expect(high.shadowMapSize).toBe(1024);
    expect(high.shadowType).toBe("pcf");
    expect(pixelRatioFor("high", 3)).toBe(2);
    expect(pixelRatioFor("high", 1.25)).toBe(1.25);
  });
  it("medium: ratio up to 1.5, shadow map 512", () => {
    expect(levelSettings("medium").shadowMapSize).toBe(512);
    expect(pixelRatioFor("medium", 3)).toBe(1.5);
    expect(pixelRatioFor("medium", 1)).toBe(1);
  });
  it("low: ratio 1, no shadows, nearer fog, 2 point lights", () => {
    const low = levelSettings("low");
    expect(pixelRatioFor("low", 3)).toBe(1);
    expect(low.shadowType).toBe("off");
    expect(low.maxPointLights).toBe(2);
    expect(low.fogNear).toBeLessThan(levelSettings("high").fogNear);
  });
});

describe("quality controller", () => {
  it("keeps the level at a steady 60 fps below the up time", () => {
    const controller = createQualityController("medium");
    const { changes } = run(controller, 0, 7, 60);
    expect(changes).toEqual([]);
    expect(controller.level()).toBe("medium");
  });

  it("goes down one level when the average is below 50 fps for 2 s", () => {
    const controller = createQualityController("high");
    const { changes } = run(controller, 0, 3, 30);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.[1]).toBe("medium");
    expect(changes[0]?.[0]).toBeGreaterThanOrEqual(2);
    expect(changes[0]?.[0]).toBeLessThanOrEqual(3);
    expect(controller.level()).toBe("medium");
  });

  it("does not go down before the window is full", () => {
    const controller = createQualityController("high");
    const { changes } = run(controller, 0, 1.5, 20);
    expect(changes).toEqual([]);
  });

  it("does not go down at 52 fps", () => {
    const controller = createQualityController("high");
    expect(run(controller, 0, 10, 52).changes).toEqual([]);
  });

  it("one short slow frame does not make a drop", () => {
    const controller = createQualityController("high");
    const first = run(controller, 0, 1, 60);
    controller.sample(0.1, first.end + 0.1);
    const second = run(controller, first.end + 0.1, 3, 60);
    expect(second.changes).toEqual([]);
  });

  it("makes at most one change in 3 s", () => {
    const controller = createQualityController("high");
    const { changes } = run(controller, 0, 12, 20);
    expect(changes.map(([, level]) => level)).toEqual(["medium", "low"]);
    const [first, second] = changes;
    expect((second?.[0] ?? 0) - (first?.[0] ?? 0)).toBeGreaterThanOrEqual(3);
  });

  it("stays at low when it is already low", () => {
    const controller = createQualityController("low");
    expect(run(controller, 0, 10, 20).changes).toEqual([]);
    expect(controller.level()).toBe("low");
  });

  it("goes up one level when the average is above 58 fps for 8 s", () => {
    const controller = createQualityController("low");
    const { changes } = run(controller, 0, 12, 60);
    expect(changes).toHaveLength(1);
    expect(changes[0]?.[1]).toBe("medium");
    expect(changes[0]?.[0]).toBeGreaterThanOrEqual(8);
    expect(changes[0]?.[0]).toBeLessThan(10);
  });

  it("does not go up at 56 fps", () => {
    const controller = createQualityController("low");
    expect(run(controller, 0, 30, 56).changes).toEqual([]);
  });

  it("a dip resets the 8 s up time", () => {
    const controller = createQualityController("low");
    const a = run(controller, 0, 6, 60);
    const b = run(controller, a.end, 1, 40);
    expect(b.changes).toEqual([]);
    const c = run(controller, b.end, 6, 60);
    expect(c.changes).toEqual([]);
    const d = run(controller, c.end, 4, 60);
    expect(d.changes).toHaveLength(1);
  });

  it("does not go up at high", () => {
    const controller = createQualityController("high");
    expect(run(controller, 0, 30, 60).changes).toEqual([]);
  });

  it("goes up twice in a row with 3 s between the changes", () => {
    const controller = createQualityController("low");
    const { changes } = run(controller, 0, 30, 60);
    expect(changes.map(([, level]) => level)).toEqual(["medium", "high"]);
  });

  it("never goes up after 2 drops in one session", () => {
    const controller = createQualityController("high");
    const slow = run(controller, 0, 8, 20);
    expect(slow.changes.map(([, level]) => level)).toEqual(["medium", "low"]);
    const fast = run(controller, slow.end, 60, 60);
    expect(fast.changes).toEqual([]);
    expect(controller.level()).toBe("low");
  });

  it("goes up after 1 drop", () => {
    const controller = createQualityController("high");
    const slow = run(controller, 0, 3, 20);
    expect(slow.changes).toHaveLength(1);
    const fast = run(controller, slow.end, 12, 60);
    expect(fast.changes.map(([, level]) => level)).toEqual(["high"]);
  });

  it("counts the drops", () => {
    const controller = createQualityController("high");
    run(controller, 0, 8, 20);
    expect(controller.drops()).toBe(2);
  });

  it("reports the average fps of the window", () => {
    const controller = createQualityController("high");
    expect(controller.fps()).toBe(0);
    run(controller, 0, 3, 40);
    expect(controller.fps()).toBeCloseTo(40, 0);
  });

  it("ignores a frame with a time of zero or less", () => {
    const controller = createQualityController("high");
    expect(controller.sample(0, 1)).toBeNull();
    expect(controller.sample(-1, 2)).toBeNull();
    expect(controller.fps()).toBe(0);
  });

  it("restarts the window after a pause", () => {
    const controller = createQualityController("high");
    run(controller, 0, 1, 60);
    controller.reset();
    expect(controller.fps()).toBe(0);
  });
});
