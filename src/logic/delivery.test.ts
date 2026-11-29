import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import {
  createDelivery,
  dwellShare,
  pickTarget,
  pickupZone,
  stepDelivery,
} from "./delivery";
import type { DeliveryState } from "./delivery";
import { createGraves, type Grave } from "./graves";
import type { HearseState } from "./hearse";
import { buildMap } from "./map";
import { createRandom } from "./random";
import { chapelDoor } from "./zombies";

const map = buildMap(CONFIG.map);
const D = CONFIG.delivery;
const STEP = CONFIG.logicStepSeconds;
const door = chapelDoor(map);
const pickup = pickupZone(map);

function hearseAt(x: number, z: number, speed = 0): HearseState {
  return { x, z, heading: 0, speed };
}

function graveById(graves: readonly Grave[], id: number): Grave {
  const grave = graves.find((item) => item.id === id);
  if (grave === undefined) {
    throw new Error("Test grave is missing.");
  }
  return grave;
}

/** Step the delivery for `seconds` with a hearse that does not move. */
function dwell(
  start: DeliveryState,
  hearse: HearseState,
  graves: readonly Grave[],
  seconds: number,
  rng: () => number,
) {
  let state = start;
  const events: ReturnType<typeof stepDelivery>["events"] = [];
  for (let i = 0; i < Math.round(seconds / STEP); i += 1) {
    const result = stepDelivery(state, hearse, map, graves, STEP, rng);
    state = result.state;
    events.push(...result.events);
  }
  return { state, events };
}

describe("pickupZone", () => {
  it("is in front of the chapel door, on the road side", () => {
    expect(pickup.x).toBeCloseTo(door.x, 6);
    expect(pickup.z).toBeGreaterThan(door.z);
    expect(pickup.z - door.z).toBeCloseTo(D.pickupFromDoor, 6);
  });
});

describe("pickTarget", () => {
  const graves = createGraves(map);

  it("takes a standing grave that is far enough from the chapel", () => {
    const rng = createRandom(3);
    for (let i = 0; i < 50; i += 1) {
      const id = pickTarget(map, graves, null, rng);
      expect(id).not.toBeNull();
      const grave = graveById(graves, id ?? -1);
      expect(
        Math.hypot(grave.x - door.x, grave.z - door.z),
      ).toBeGreaterThanOrEqual(D.minChapelDistance);
    }
  });

  it("never takes the same grave twice in a row", () => {
    const rng = createRandom(4);
    let previous: number | null = null;
    for (let i = 0; i < 100; i += 1) {
      const id = pickTarget(map, graves, previous, rng);
      expect(id).not.toBe(previous);
      previous = id;
    }
  });

  it("never takes a broken grave", () => {
    const rng = createRandom(5);
    const broken = graves.map((grave) =>
      grave.id % 2 === 0 ? { ...grave, state: "broken" as const } : grave,
    );
    for (let i = 0; i < 100; i += 1) {
      const id = pickTarget(map, broken, null, rng);
      expect(graveById(broken, id ?? -1).state).toBe("standing");
    }
  });

  it("gives the same grave for the same seed", () => {
    expect(pickTarget(map, graves, null, createRandom(9))).toBe(
      pickTarget(map, graves, null, createRandom(9)),
    );
  });

  it("gives null when no grave fits", () => {
    const none = graves.map((grave) => ({
      ...grave,
      state: "broken" as const,
    }));
    expect(pickTarget(map, none, null, createRandom(1))).toBeNull();
  });
});

describe("createDelivery", () => {
  it("starts with the coffin at the chapel and a target", () => {
    const state = createDelivery(map, createGraves(map), createRandom(2));
    expect(state.coffin).toBe("atChapel");
    expect(state.targetGraveId).not.toBeNull();
    expect(state.dwell).toBe(0);
    expect(state.deliveries).toBe(0);
  });
});

describe("pickup", () => {
  const graves = createGraves(map);
  const start = createDelivery(map, graves, createRandom(2));

  it("loads the coffin after the pickup time in the zone, slow", () => {
    const rng = createRandom(1);
    const early = dwell(
      start,
      hearseAt(pickup.x, pickup.z),
      graves,
      D.pickupSeconds - 0.1,
      rng,
    );
    expect(early.state.coffin).toBe("atChapel");
    expect(early.events).toEqual([]);
    const done = dwell(
      start,
      hearseAt(pickup.x, pickup.z),
      graves,
      D.pickupSeconds + 0.1,
      rng,
    );
    expect(done.state.coffin).toBe("inHearse");
    expect(done.events).toEqual([{ type: "coffinLoaded" }]);
    expect(done.state.dwell).toBe(0);
    expect(done.state.targetGraveId).toBe(start.targetGraveId);
  });

  it("does not load at the speed limit or faster", () => {
    const result = dwell(
      start,
      hearseAt(pickup.x, pickup.z, D.maxSpeed),
      graves,
      2,
      createRandom(1),
    );
    expect(result.state.coffin).toBe("atChapel");
    expect(result.state.dwell).toBe(0);
  });

  it("does not load outside the zone", () => {
    const outside = hearseAt(pickup.x + D.pickupRadius + 0.1, pickup.z);
    const result = dwell(start, outside, graves, 2, createRandom(1));
    expect(result.state.coffin).toBe("atChapel");
  });

  it("resets the dwell time when the hearse leaves the zone or is too fast", () => {
    const rng = createRandom(1);
    const inside = dwell(start, hearseAt(pickup.x, pickup.z), graves, 0.3, rng);
    expect(inside.state.dwell).toBeCloseTo(0.3, 6);
    expect(dwellShare(inside.state)).toBeCloseTo(0.3 / D.pickupSeconds, 6);
    const left = dwell(
      inside.state,
      hearseAt(pickup.x + 10, pickup.z),
      graves,
      STEP,
      rng,
    );
    expect(left.state.dwell).toBe(0);
    const fast = dwell(
      inside.state,
      hearseAt(pickup.x, pickup.z, 5),
      graves,
      STEP,
      rng,
    );
    expect(fast.state.dwell).toBe(0);
  });

  it("does not deliver at the grave before the pickup", () => {
    const target = graveById(graves, start.targetGraveId ?? -1);
    const result = dwell(
      start,
      hearseAt(target.x, target.z),
      graves,
      3,
      createRandom(1),
    );
    expect(result.state.coffin).toBe("atChapel");
    expect(result.state.deliveries).toBe(0);
  });
});

describe("delivery", () => {
  const graves = createGraves(map);
  const loaded: DeliveryState = {
    ...createDelivery(map, graves, createRandom(2)),
    coffin: "inHearse",
  };
  const target = graveById(graves, loaded.targetGraveId ?? -1);

  it("delivers after the delivery time in the grave zone, slow", () => {
    const rng = createRandom(1);
    const hearse = hearseAt(target.x + D.graveRadius - 0.1, target.z);
    const early = dwell(loaded, hearse, graves, D.deliverSeconds - 0.1, rng);
    expect(early.state.coffin).toBe("inHearse");
    expect(early.events).toEqual([]);
    const done = dwell(loaded, hearse, graves, D.deliverSeconds + 0.1, rng);
    expect(done.events).toEqual([
      { type: "coffinDelivered", graveId: target.id },
    ]);
    expect(done.state.deliveries).toBe(1);
    expect(done.state.coffin).toBe("atChapel");
    expect(done.state.dwell).toBe(0);
  });

  it("gives a new target that is not the delivered grave", () => {
    const rng = createRandom(1);
    const done = dwell(
      loaded,
      hearseAt(target.x, target.z),
      graves,
      D.deliverSeconds + 0.1,
      rng,
    );
    expect(done.state.targetGraveId).not.toBeNull();
    expect(done.state.targetGraveId).not.toBe(target.id);
  });

  it("does not deliver when too fast or outside the zone", () => {
    const rng = createRandom(1);
    const fast = dwell(
      loaded,
      hearseAt(target.x, target.z, D.maxSpeed + 1),
      graves,
      2,
      rng,
    );
    expect(fast.state.deliveries).toBe(0);
    const outside = hearseAt(target.x + D.graveRadius + 0.1, target.z);
    expect(dwell(loaded, outside, graves, 2, rng).state.deliveries).toBe(0);
  });

  it("resets the dwell time when the hearse leaves the zone", () => {
    const rng = createRandom(1);
    const inside = dwell(
      loaded,
      hearseAt(target.x, target.z),
      graves,
      0.6,
      rng,
    );
    expect(inside.state.dwell).toBeCloseTo(0.6, 6);
    const left = dwell(
      inside.state,
      hearseAt(target.x + 9, target.z),
      graves,
      STEP,
      rng,
    );
    expect(left.state.dwell).toBe(0);
    // A new stay needs the whole time again.
    const again = dwell(
      left.state,
      hearseAt(target.x, target.z),
      graves,
      0.6,
      rng,
    );
    expect(again.state.deliveries).toBe(0);
  });

  it("ignores the pickup zone while the coffin is in the hearse", () => {
    const result = dwell(
      loaded,
      hearseAt(pickup.x, pickup.z),
      graves,
      2,
      createRandom(1),
    );
    expect(result.state).toEqual(loaded);
    expect(result.events).toEqual([]);
  });

  it("does the whole loop again: pickup, delivery, pickup, delivery", () => {
    const rng = createRandom(7);
    let state = createDelivery(map, graves, rng);
    const delivered: number[] = [];
    for (let round = 0; round < 4; round += 1) {
      state = dwell(state, hearseAt(pickup.x, pickup.z), graves, 1, rng).state;
      expect(state.coffin).toBe("inHearse");
      const at = graveById(graves, state.targetGraveId ?? -1);
      const result = dwell(state, hearseAt(at.x, at.z), graves, 1, rng);
      state = result.state;
      delivered.push(at.id);
      expect(state.deliveries).toBe(round + 1);
    }
    for (let i = 1; i < delivered.length; i += 1) {
      expect(delivered[i]).not.toBe(delivered[i - 1]);
    }
  });

  it("gives no target when no grave stands, and delivers nothing", () => {
    const none = graves.map((grave) => ({
      ...grave,
      state: "broken" as const,
    }));
    const state = createDelivery(map, none, createRandom(1));
    expect(state.targetGraveId).toBeNull();
    expect(dwellShare(state)).toBe(0);
    const loadedNone = { ...state, coffin: "inHearse" as const };
    const result = dwell(loadedNone, hearseAt(0, 0), none, 2, createRandom(1));
    expect(result.events).toEqual([]);
  });
});
