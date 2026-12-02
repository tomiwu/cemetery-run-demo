import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import {
  createClimb,
  stepClimb,
  topSpeedFactor,
  type ClimbResult,
  type ClimbState,
  type ClimbStep,
} from "./climb";
import type { HearseState } from "./hearse";
import type { Zombie } from "./zombies";

const DT = 1 / 60;

function zombie(x: number, z: number, id = 1): Zombie {
  return {
    id,
    x,
    z,
    heading: 0,
    speed: 0.9,
    state: "walking",
    side: 0,
    goalX: x,
    goalZ: z,
    goalLeft: 0,
  };
}

const hearseAt = (speed: number): HearseState => ({
  x: 0,
  z: 0,
  heading: 0,
  speed,
});

const free = (): boolean => false;

function step(
  state: ClimbState,
  zombies: readonly Zombie[],
  speed: number,
  impacts: readonly number[] = [],
  dt = DT,
): ClimbResult {
  const input: ClimbStep = {
    hearse: hearseAt(speed),
    zombies,
    impacts,
    nextId: 100,
    zombieSpeed: 1,
    isBlocked: free,
  };
  return stepClimb(state, input, dt);
}

/** Run for `seconds` with the same zombies and speed. The zombies that stay are kept. */
function run(
  state: ClimbState,
  zombies: readonly Zombie[],
  speed: number,
  seconds: number,
): ClimbResult {
  let current: ClimbResult = {
    state,
    zombies: [...zombies],
    nextId: 100,
    events: [],
    coffinLost: false,
    thrown: 0,
  };
  const steps = Math.round(seconds / DT);
  const events: ClimbResult["events"] = [];
  let thrown = 0;
  let coffinLost = false;
  for (let i = 0; i < steps; i += 1) {
    current = step(current.state, current.zombies, speed);
    events.push(...current.events);
    thrown += current.thrown;
    coffinLost ||= current.coffinLost;
  }
  return { ...current, events, thrown, coffinLost };
}

describe("topSpeedFactor", () => {
  it("lowers the top speed by 8 % for each zombie inside", () => {
    expect(topSpeedFactor(0)).toBe(1);
    expect(topSpeedFactor(1)).toBeCloseTo(0.92, 9);
    expect(topSpeedFactor(2)).toBeCloseTo(0.84, 9);
  });
});

describe("climb in", () => {
  it("a zombie near a slow hearse climbs in after 0.6 s", () => {
    const result = run(createClimb(), [zombie(1.5, 0)], 0, 0.7);
    expect(result.state.inside).toBe(1);
    expect(result.zombies).toHaveLength(0);
    expect(result.events).toHaveLength(1);
  });

  it("sends the climb-in event with the place of the zombie", () => {
    let current = step(createClimb(), [zombie(1.5, 0)], 0);
    const events: ClimbResult["events"] = [];
    for (let i = 0; i < 40; i += 1) {
      current = step(current.state, current.zombies, 0);
      events.push(...current.events);
    }
    expect(events).toEqual([{ type: "zombieClimbedIn", id: 1, x: 1.5, z: 0 }]);
  });

  it("does not climb in before the time is up", () => {
    const result = run(createClimb(), [zombie(1.5, 0)], 0, 0.5);
    expect(result.state.inside).toBe(0);
    expect(result.zombies).toHaveLength(1);
  });

  it("a zombie at the rear end of the hearse is near", () => {
    const rear = CONFIG.collision.colliderOffset + 1.5;
    const result = run(createClimb(), [zombie(0, -rear)], 0, 0.7);
    expect(result.state.inside).toBe(1);
  });

  it("a zombie that is too far does not climb in", () => {
    const result = run(
      createClimb(),
      [zombie(CONFIG.climb.radius + 0.5, 0)],
      0,
      2,
    );
    expect(result.state.inside).toBe(0);
  });

  it("a hearse that is too fast gets no climb-in", () => {
    const result = run(
      createClimb(),
      [zombie(1.5, 0)],
      CONFIG.climb.maxSpeed,
      2,
    );
    expect(result.state.inside).toBe(0);
    expect(result.zombies).toHaveLength(1);
  });

  it("a short fast moment resets the time", () => {
    let current = run(createClimb(), [zombie(1.5, 0)], 0, 0.5);
    current = step(current.state, current.zombies, 5);
    current = run(current.state, current.zombies, 0, 0.5);
    expect(current.state.inside).toBe(0);
    current = run(current.state, current.zombies, 0, 0.2);
    expect(current.state.inside).toBe(1);
  });

  it("a popped zombie does not climb in", () => {
    const popped: Zombie = { ...zombie(1.5, 0), state: "popped" };
    const result = run(createClimb(), [popped], 0, 2);
    expect(result.state.inside).toBe(0);
  });

  it("each zombie has its own time", () => {
    const result = run(
      createClimb(),
      [zombie(1.5, 0, 1), zombie(-1.5, 0, 2)],
      0,
      0.7,
    );
    expect(result.state.inside).toBe(2);
    expect(result.coffinLost).toBe(false);
  });
});

describe("coffin lost", () => {
  const three = [zombie(1.5, 0, 1), zombie(-1.5, 0, 2), zombie(1.5, 1, 3)];

  it("at 3 inside the coffin is lost and the zombies jump out", () => {
    const result = run(createClimb(), three, 0, 0.7);
    expect(result.coffinLost).toBe(true);
    expect(result.events.some((event) => event.type === "coffinLost")).toBe(
      true,
    );
    expect(result.state.inside).toBe(0);
    const walking = result.zombies.filter((item) => item.state === "walking");
    expect(walking).toHaveLength(CONFIG.climb.loseCoffinAt);
    for (const item of walking) {
      expect(Math.hypot(item.x, item.z)).toBeCloseTo(
        CONFIG.climb.jumpOutRadius,
        6,
      );
    }
    expect(new Set(walking.map((item) => item.id)).size).toBe(3);
  });

  it("the zombies that jump out are new ones with ids from nextId", () => {
    const result = step(
      { inside: 2, near: [{ id: 3, seconds: 0.59 }], fastSeconds: 0 },
      [zombie(1.5, 1, 3)],
      0,
    );
    expect(result.coffinLost).toBe(true);
    expect(result.nextId).toBe(103);
    expect(result.zombies.map((item) => item.id)).toEqual([100, 101, 102]);
  });

  it("jumped-out zombies stay out of a blocked place when another one is free", () => {
    const input: ClimbStep = {
      hearse: hearseAt(0),
      zombies: [zombie(1.5, 1, 3)],
      impacts: [],
      nextId: 100,
      zombieSpeed: 1,
      // The whole rear half is blocked.
      isBlocked: (_x, z) => z < 0,
    };
    const result = stepClimb(
      { inside: 2, near: [{ id: 3, seconds: 0.59 }], fastSeconds: 0 },
      input,
      DT,
    );
    for (const item of result.zombies) {
      expect(item.z).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("shake off", () => {
  const inside = (count: number): ClimbState => ({
    inside: count,
    near: [],
    fastSeconds: 0,
  });

  it("1.5 s at 8 m/s throws one zombie out", () => {
    const result = run(inside(2), [], CONFIG.climb.shakeSpeed, 1.6);
    expect(result.state.inside).toBe(1);
    expect(result.thrown).toBe(1);
  });

  it("the event holds the start and the landing place", () => {
    let current: ClimbResult = {
      state: inside(1),
      zombies: [],
      nextId: 100,
      events: [],
      coffinLost: false,
      thrown: 0,
    };
    const events: ClimbResult["events"] = [];
    for (let i = 0; i < 100; i += 1) {
      current = step(current.state, current.zombies, 9);
      events.push(...current.events);
    }
    expect(events).toHaveLength(1);
    const [event] = events;
    expect(event?.type).toBe("zombieThrownOut");
    if (event?.type === "zombieThrownOut") {
      // Heading 0 drives to +z: the rear door is at -z.
      expect(event.x).toBeCloseTo(0, 9);
      expect(event.z).toBeLessThan(-2);
      expect(event.toZ).toBeCloseTo(event.z - CONFIG.climb.throwDistance, 9);
    }
  });

  it("a speed below 8 m/s does not shake anyone off", () => {
    const result = run(inside(2), [], CONFIG.climb.shakeSpeed - 0.5, 3);
    expect(result.state.inside).toBe(2);
  });

  it("a dip under the speed resets the time", () => {
    let current = run(inside(1), [], 9, 1.2);
    current = step(current.state, [], 5);
    current = run(current.state, [], 9, 1.2);
    expect(current.state.inside).toBe(1);
  });

  it("one more zombie goes out after each 1.5 s", () => {
    const result = run(inside(3), [], 9, 3.1);
    expect(result.state.inside).toBe(1);
  });

  it("a hard hit of 5 m/s throws one zombie out", () => {
    const result = step(inside(2), [], 6, [CONFIG.climb.shakeImpact]);
    expect(result.state.inside).toBe(1);
    expect(result.thrown).toBe(1);
  });

  it("a soft hit does not", () => {
    const result = step(inside(2), [], 6, [CONFIG.climb.shakeImpact - 0.1]);
    expect(result.state.inside).toBe(2);
  });

  it("nothing is thrown when no zombie is inside", () => {
    const result = step(inside(0), [], 9, [8]);
    expect(result.thrown).toBe(0);
    expect(result.state.inside).toBe(0);
  });
});
