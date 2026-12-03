import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import { pushOutOfHearse } from "./collision";
import { buildMap } from "./map";
import {
  createPowerUps,
  flamePops,
  hearseTuning,
  inFlameCone,
  placeBox,
  stepPowerUps,
  type PowerUpState,
} from "./powerups";
import { createRandom } from "./random";
import type { Zombie } from "./zombies";

const CFG = CONFIG.powerUps;
const map = buildMap(CONFIG.map);
const DT = CONFIG.logicStepSeconds;

/** A hearse far from every box, looking to +z (heading 0). */
const hearse = (x = 0, z = 0, heading = 0) => ({ x, z, heading, speed: 0 });

function zombie(x: number, z: number, id = 1): Zombie {
  return {
    id,
    x,
    z,
    heading: 0,
    speed: 1,
    state: "walking",
    side: 0,
    goalX: x,
    goalZ: z,
    goalLeft: 0,
  };
}

/** A state with one box at a place and nothing else. */
function withBox(
  x: number,
  z: number,
  fixed?: "boost" | "flame",
): PowerUpState {
  const empty: PowerUpState = {
    boxes: [],
    respawns: [],
    active: null,
    nextId: 1,
  };
  return placeBox(empty, x, z, fixed);
}

/** Run steps until `seconds` have passed. */
function run(
  state: PowerUpState,
  seconds: number,
  at = hearse(-30, 40),
  seed = 3,
): { state: PowerUpState; events: ReturnType<typeof stepPowerUps>["events"] } {
  const rng = createRandom(seed);
  const events: ReturnType<typeof stepPowerUps>["events"] = [];
  let current = state;
  for (let i = 0; i < Math.round(seconds / DT); i += 1) {
    const result = stepPowerUps(current, at, map, DT, rng);
    current = result.state;
    events.push(...result.events);
  }
  return { state: current, events };
}

describe("createPowerUps", () => {
  it("makes boxCount boxes with different ids and no power-up", () => {
    const state = createPowerUps(map, createRandom(1));
    expect(state.boxes).toHaveLength(CFG.boxCount);
    expect(new Set(state.boxes.map((box) => box.id)).size).toBe(CFG.boxCount);
    expect(state.active).toBeNull();
    expect(state.respawns).toEqual([]);
  });

  it("puts every box inside the walls, off obstacles and graves, 6 m from the start", () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const state = createPowerUps(map, createRandom(seed));
      for (const box of state.boxes) {
        expect(box.x).toBeGreaterThan(map.bounds.minX);
        expect(box.x).toBeLessThan(map.bounds.maxX);
        expect(box.z).toBeGreaterThan(map.bounds.minZ);
        expect(box.z).toBeLessThan(map.bounds.maxZ);
        for (const shape of map.obstacles) {
          if (shape.kind === "circle") {
            expect(
              Math.hypot(box.x - shape.x, box.z - shape.z),
            ).toBeGreaterThanOrEqual(shape.r + CFG.boxRadius);
          } else {
            const inside =
              box.x > shape.minX - CFG.boxRadius &&
              box.x < shape.maxX + CFG.boxRadius &&
              box.z > shape.minZ - CFG.boxRadius &&
              box.z < shape.maxZ + CFG.boxRadius;
            expect(inside).toBe(false);
          }
        }
        for (const grave of map.graves) {
          expect(Math.hypot(box.x - grave.x, box.z - grave.z)).toBeGreaterThan(
            CONFIG.map.graves.radius + CFG.boxRadius,
          );
        }
        expect(
          Math.hypot(box.x - map.hearseStart.x, box.z - map.hearseStart.z),
        ).toBeGreaterThanOrEqual(CFG.startClearance);
      }
    }
  });

  it("is the same with the same seed and different with another seed", () => {
    const a = createPowerUps(map, createRandom(7));
    const b = createPowerUps(map, createRandom(7));
    const c = createPowerUps(map, createRandom(8));
    expect(a).toEqual(b);
    expect(a.boxes).not.toEqual(c.boxes);
  });
});

describe("taking a box", () => {
  it("gives a power-up, starts its time and sends boxTaken", () => {
    const start = withBox(0, 0, "flame");
    const result = stepPowerUps(start, hearse(), map, DT, createRandom(1));
    expect(result.events).toEqual([
      { type: "boxTaken", id: 1, powerUp: "flame" },
    ]);
    expect(result.state.active).toEqual({
      type: "flame",
      secondsLeft: CFG.flame.seconds,
    });
    expect(result.state.boxes).toEqual([]);
    expect(result.state.respawns).toEqual([CFG.respawnSeconds]);
  });

  it("gives a boost with the boost time", () => {
    const result = stepPowerUps(
      withBox(0, 0, "boost"),
      hearse(),
      map,
      DT,
      createRandom(1),
    );
    expect(result.state.active).toEqual({
      type: "boost",
      secondsLeft: CFG.boost.seconds,
    });
  });

  it("takes a box that touches the hearse nose and leaves a far box", () => {
    // The hearse looks to +z. A box 2.5 m ahead of the middle touches the nose circle.
    const near = stepPowerUps(
      withBox(0, 2.5),
      hearse(),
      map,
      DT,
      createRandom(1),
    );
    expect(near.events).toHaveLength(1);
    const far = stepPowerUps(withBox(0, 5), hearse(), map, DT, createRandom(1));
    expect(far.events).toEqual([]);
    expect(far.state.boxes).toHaveLength(1);
  });

  it("uses the hearse circles of the collision code", () => {
    const place = { x: 1.6, z: 1.2 };
    const touches =
      pushOutOfHearse({ ...place, r: CFG.boxRadius }, hearse()) !== null;
    const taken =
      stepPowerUps(
        withBox(place.x, place.z),
        hearse(),
        map,
        DT,
        createRandom(1),
      ).events.length > 0;
    expect(taken).toBe(touches);
  });

  it("chooses the power-up with the injected random function", () => {
    const kinds = new Set<string>();
    for (let seed = 1; seed <= 30; seed += 1) {
      const result = stepPowerUps(
        withBox(0, 0),
        hearse(),
        map,
        DT,
        createRandom(seed),
      );
      kinds.add(result.state.active?.type ?? "none");
    }
    expect([...kinds].sort()).toEqual(["boost", "flame"]);
    const a = stepPowerUps(withBox(0, 0), hearse(), map, DT, createRandom(9));
    const b = stepPowerUps(withBox(0, 0), hearse(), map, DT, createRandom(9));
    expect(a).toEqual(b);
  });

  it("gives one power-up at a time: a new box restarts the time", () => {
    const first = run(withBox(0, 0, "boost"), DT, hearse()).state;
    expect(first.active?.type).toBe("boost");
    // Two seconds later the time is lower. A second box gives a new power-up and full time.
    const later = run(first, 2, hearse(-30, 40)).state;
    expect(later.active?.secondsLeft).toBeCloseTo(CFG.boost.seconds - 2, 1);
    const second = stepPowerUps(
      placeBox(later, 0, 0, "flame"),
      hearse(),
      map,
      DT,
      createRandom(1),
    );
    expect(second.state.active).toEqual({
      type: "flame",
      secondsLeft: CFG.flame.seconds,
    });
  });

  it("restarts the time with the same kind", () => {
    const first = run(withBox(0, 0, "flame"), 1, hearse()).state;
    const again = stepPowerUps(
      placeBox(first, 0, 0, "flame"),
      hearse(),
      map,
      DT,
      createRandom(1),
    );
    expect(again.state.active?.secondsLeft).toBe(CFG.flame.seconds);
  });
});

describe("the time of a power-up", () => {
  it("counts down and ends after its time", () => {
    const taken = run(withBox(0, 0, "flame"), DT, hearse()).state;
    const half = run(taken, CFG.flame.seconds / 2).state;
    expect(half.active?.type).toBe("flame");
    expect(half.active?.secondsLeft).toBeCloseTo(CFG.flame.seconds / 2, 1);
    const done = run(taken, CFG.flame.seconds + 0.1).state;
    expect(done.active).toBeNull();
  });

  it("keeps the boost for its own time", () => {
    const taken = run(withBox(0, 0, "boost"), DT, hearse()).state;
    expect(run(taken, CFG.boost.seconds - 0.5).state.active?.type).toBe(
      "boost",
    );
    expect(run(taken, CFG.boost.seconds + 0.1).state.active).toBeNull();
  });
});

describe("respawn", () => {
  it("brings the box back after respawnSeconds at a free place", () => {
    const taken = run(withBox(0, 0, "flame"), DT, hearse()).state;
    expect(taken.boxes).toHaveLength(0);
    const early = run(taken, CFG.respawnSeconds - 0.5).state;
    expect(early.boxes).toHaveLength(0);
    const late = run(taken, CFG.respawnSeconds + 0.1).state;
    expect(late.boxes).toHaveLength(1);
    expect(late.respawns).toEqual([]);
    const box = late.boxes[0];
    expect(box).toBeDefined();
    if (box === undefined) {
      return;
    }
    expect(box.id).not.toBe(1);
    expect(
      Math.hypot(box.x - map.hearseStart.x, box.z - map.hearseStart.z),
    ).toBeGreaterThanOrEqual(CFG.startClearance);
    expect(Math.abs(box.x)).toBeLessThan(map.bounds.maxX);
  });

  it("puts the new box away from the hearse", () => {
    for (let seed = 1; seed <= 20; seed += 1) {
      const taken = run(withBox(0, 0, "flame"), DT, hearse(0, 0), seed).state;
      const late = run(taken, CFG.respawnSeconds + 0.1, hearse(0, 0), seed);
      const box = late.state.boxes[0];
      expect(box).toBeDefined();
      if (box !== undefined) {
        expect(Math.hypot(box.x, box.z)).toBeGreaterThanOrEqual(
          CFG.startClearance,
        );
      }
    }
  });

  it("does not make more than boxCount boxes", () => {
    let state = withBox(20, 20);
    state = placeBox(state, 20, 26);
    state = placeBox(state, -20, 20);
    state = placeBox(state, 0, 0, "flame");
    expect(state.boxes).toHaveLength(CFG.boxCount + 1);
    const taken = run(state, DT, hearse()).state;
    expect(taken.boxes).toHaveLength(CFG.boxCount);
    const late = run(taken, CFG.respawnSeconds + 0.5).state;
    expect(late.boxes).toHaveLength(CFG.boxCount);
    expect(late.respawns).toEqual([]);
  });
});

describe("hearseTuning", () => {
  it("is neutral without a boost", () => {
    expect(hearseTuning(null)).toEqual({ speed: 1, turn: 1, drift: undefined });
    expect(hearseTuning({ type: "flame", secondsLeft: 2 })).toEqual({
      speed: 1,
      turn: 1,
      drift: undefined,
    });
  });

  it("gives the boost factors and the drift grip", () => {
    expect(hearseTuning({ type: "boost", secondsLeft: 2 })).toEqual({
      speed: CFG.boost.topSpeedFactor,
      turn: CFG.boost.turnFactor,
      drift: CFG.boost.driftGrip,
    });
  });
});

describe("flame cone", () => {
  const range = CFG.flame.range;
  const muzzle = CFG.flame.muzzle;

  it("holds a zombie in front of the nose and inside the angle", () => {
    expect(inFlameCone(hearse(), 0, muzzle + 2)).toBe(true);
    expect(inFlameCone(hearse(), 0, muzzle + range - 0.01)).toBe(true);
    // At 2 m from the nose, 25 degrees is 0.93 m to the side.
    expect(inFlameCone(hearse(), 0.8, muzzle + 2)).toBe(true);
  });

  it("holds no zombie that is outside the angle, too far, or behind", () => {
    expect(inFlameCone(hearse(), 1.2, muzzle + 2)).toBe(false);
    expect(inFlameCone(hearse(), 0, muzzle + range + 0.1)).toBe(false);
    expect(inFlameCone(hearse(), 0, -3)).toBe(false);
    expect(inFlameCone(hearse(), 3, 0)).toBe(false);
  });

  it("turns with the heading", () => {
    // Heading PI/2 looks to +x.
    const east = hearse(10, 10, Math.PI / 2);
    expect(inFlameCone(east, 10 + muzzle + 2, 10)).toBe(true);
    expect(inFlameCone(east, 10, 10 + muzzle + 2)).toBe(false);
  });

  it("pops each walking zombie in the cone and none outside it", () => {
    const zombies = [
      zombie(0, muzzle + 1, 1),
      zombie(0.5, muzzle + 3, 2),
      zombie(4, muzzle + 1, 3),
      zombie(0, muzzle + range + 1, 4),
      zombie(0, -4, 5),
      { ...zombie(0, muzzle + 2, 6), state: "popped" as const },
    ];
    const result = flamePops(
      { type: "flame", secondsLeft: 2 },
      hearse(),
      zombies,
    );
    expect(result.events.map((event) => event.id)).toEqual([1, 2]);
    expect(result.events.every((event) => event.cause === "flame")).toBe(true);
    expect(result.events[0]).toEqual({
      type: "zombieHit",
      id: 1,
      x: 0,
      z: muzzle + 1,
      cause: "flame",
    });
    expect(result.zombies.map((item) => item.state)).toEqual([
      "popped",
      "popped",
      "walking",
      "walking",
      "walking",
      "popped",
    ]);
  });

  it("pops nothing without a flame", () => {
    const zombies = [zombie(0, muzzle + 1)];
    for (const active of [null, { type: "boost" as const, secondsLeft: 3 }]) {
      const result = flamePops(active, hearse(), zombies);
      expect(result.events).toEqual([]);
      expect(result.zombies).toBe(zombies);
    }
  });
});
