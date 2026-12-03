import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import { buildMap } from "./map";
import { createRandom } from "./random";
import { pickupZone } from "./delivery";
import { placeBox } from "./powerups";
import { waveAt, waveParams } from "./waves";
import { blocked } from "./zombies";
import { createWorld, stepWorld, type World } from "./world";

const map = buildMap(CONFIG.map);
const NO_INPUT = { x: 0, y: 0 };
const STEP = CONFIG.logicStepSeconds;

function run(
  world: World,
  seconds: number,
  rng: () => number,
  input = NO_INPUT,
): World {
  let current = world;
  for (let i = 0; i < Math.round(seconds / STEP); i += 1) {
    current = stepWorld(current, input, STEP, rng);
  }
  return current;
}

/** The same world with a round that does not end in a long test. */
function longRound(world: World): World {
  return { ...world, round: { ...world.round, timeLeft: 1e9 } };
}

describe("createWorld", () => {
  it("starts with the hearse at the start point", () => {
    const world = createWorld(map, createRandom(1));
    expect(world.hearse).toEqual({
      x: map.hearseStart.x,
      z: map.hearseStart.z,
      heading: map.hearseStart.heading,
      speed: 0,
    });
    expect(world.time).toBe(0);
    expect(world.events).toEqual([]);
  });
});

describe("stepWorld", () => {
  it("counts the time", () => {
    const world = run(createWorld(map, createRandom(1)), 1, createRandom(1));
    expect(world.time).toBeCloseTo(1, 6);
  });

  it("moves the hearse with the input", () => {
    const before = createWorld(map, createRandom(1));
    const after = run(before, 1, createRandom(1), { x: 0, y: 1 });
    expect(after.hearse.z).toBeLessThan(before.hearse.z);
  });

  it("stops the hearse at the wall", () => {
    const world = run(createWorld(map, createRandom(1)), 12, createRandom(1), {
      x: 1,
      y: 0,
    });
    expect(world.hearse.x).toBeLessThanOrEqual(
      CONFIG.map.width / 2 - CONFIG.collision.colliderRadius + 1e-9,
    );
  });

  it("spawns a new zombie each wave-0 interval when fewer than the maximum walk", () => {
    // Pop the horde so that many zombies are missing, but keep the minimum filled.
    const world = createWorld(map, createRandom(1));
    const alive = world.zombies.length;
    expect(alive).toBe(waveParams(0).minAlive);
    const later = run(
      world,
      waveParams(0).spawnInterval + 0.1,
      createRandom(2),
    );
    expect(later.zombies.length).toBe(alive + 1);
    expect(new Set(later.zombies.map((z) => z.id)).size).toBe(alive + 1);
  });

  it("never has more walking zombies than the maximum of the wave", () => {
    let world = longRound(createWorld(map, createRandom(1)));
    const rng = createRandom(3);
    for (let i = 0; i < 60 * 200; i += 1) {
      world = stepWorld(world, NO_INPUT, STEP, rng);
      expect(
        world.zombies.filter((z) => z.state === "walking").length,
      ).toBeLessThanOrEqual(waveParams(waveAt(world.time)).maxAlive);
    }
    // At the end of a long round the maximum is the cap, and the horde fills it. Zombies inside
    // the hearse count as part of the horde.
    expect(world.zombies.length + world.climb.inside).toBe(
      CONFIG.waves.maxAliveCap,
    );
  });

  it("starts the round with the horde: at least 10 zombies walk at time 0", () => {
    const world = createWorld(map, createRandom(1));
    expect(world.zombies.length).toBeGreaterThanOrEqual(10);
    expect(world.zombies.every((z) => z.state === "walking")).toBe(true);
    expect(new Set(world.zombies.map((z) => z.id)).size).toBe(
      world.zombies.length,
    );
    expect(world.nextId).toBe(world.zombies.length + 1);
  });

  it("has at least 10 walking zombies at every step of a full round (seed 1)", () => {
    const rng = createRandom(1);
    let world = createWorld(map, rng);
    let least = Infinity;
    // The hearse drives around and pops zombies on the way.
    for (let i = 0; i < Math.round(CONFIG.round.seconds / STEP) + 60; i += 1) {
      const t = i * STEP;
      world = stepWorld(world, { x: Math.sin(t * 0.8), y: -1 }, STEP, rng);
      least = Math.min(
        least,
        world.zombies.filter((z) => z.state === "walking").length,
      );
    }
    expect(world.round.phase).toBe("ended");
    expect(world.popped).toBeGreaterThan(0);
    expect(least).toBeGreaterThanOrEqual(CONFIG.waves.first.minAlive);
  });

  it("refills the horde at once when zombies pop", () => {
    const world = createWorld(map, createRandom(1));
    // Mark 6 zombies as popped, as if the hearse hit them.
    const hurt = world.zombies.map((z, i) =>
      i < 6 ? { ...z, state: "popped" as const } : z,
    );
    const next = stepWorld(
      { ...world, zombies: hurt },
      NO_INPUT,
      STEP,
      createRandom(3),
    );
    expect(next.zombies.filter((z) => z.state === "walking").length).toBe(
      waveParams(0).minAlive,
    );
  });

  it("walks the zombies toward a near hearse and keeps the far ones wandering", () => {
    const rng = createRandom(1);
    let world = createWorld(map, rng);
    world = run(world, 6, rng);
    const { hearse } = world;
    const near = world.zombies.filter(
      (z) =>
        Math.hypot(z.x - hearse.x, z.z - hearse.z) <= CONFIG.zombie.chaseRadius,
    );
    const next = stepWorld(world, NO_INPUT, STEP, rng);
    for (const z of near) {
      const after = next.zombies.find((item) => item.id === z.id);
      if (after !== undefined && after.state === "walking") {
        expect(
          Math.hypot(after.x - hearse.x, after.z - hearse.z),
        ).toBeLessThanOrEqual(
          Math.hypot(z.x - hearse.x, z.z - hearse.z) + 1e-9,
        );
      }
    }
  });

  it("sends a waveStarted event at 10 s, 20 s and so on, and none for wave 0", () => {
    const rng = createRandom(1);
    let world = longRound(createWorld(map, rng));
    const waves: number[] = [];
    for (let i = 0; i < Math.round(35 / STEP); i += 1) {
      world = stepWorld(world, NO_INPUT, STEP, rng);
      for (const event of world.events) {
        if (event.type === "waveStarted") {
          waves.push(event.wave);
        }
      }
    }
    expect(waves).toEqual([1, 2, 3]);
  });

  it("spawns faster zombies in a later wave", () => {
    const rng = createRandom(1);
    let world = longRound(createWorld(map, rng));
    const known = new Map<number, number>();
    for (let i = 0; i < Math.round(45 / STEP); i += 1) {
      world = stepWorld(world, NO_INPUT, STEP, rng);
      for (const z of world.zombies) {
        if (!known.has(z.id)) {
          known.set(z.id, z.speed);
        }
      }
    }
    const speeds = [...known.values()];
    expect(Math.min(...speeds)).toBe(waveParams(0).speed);
    expect(Math.max(...speeds)).toBe(waveParams(4).speed);
    expect(Math.max(...speeds)).toBeLessThanOrEqual(CONFIG.waves.maxSpeed);
  });

  it("never spawns a zombie in the pickup zone or the dug grave zone", () => {
    const rng = createRandom(7);
    let world = longRound(createWorld(map, rng));
    const known = new Set<number>();
    const check = (w: World): void => {
      const target = w.graves.find((g) => g.id === w.delivery.targetGraveId);
      const pickup = pickupZone(map);
      for (const z of w.zombies) {
        if (!known.has(z.id)) {
          known.add(z.id);
          expect(Math.hypot(z.x - pickup.x, z.z - pickup.z)).toBeGreaterThan(
            CONFIG.delivery.pickupRadius,
          );
          if (target !== undefined) {
            expect(Math.hypot(z.x - target.x, z.z - target.z)).toBeGreaterThan(
              CONFIG.delivery.graveRadius,
            );
          }
        }
      }
    };
    check(world);
    for (let i = 0; i < 60 * 90; i += 1) {
      const t = i * STEP;
      world = stepWorld(world, { x: Math.sin(t * 0.8), y: -1 }, STEP, rng);
      check(world);
    }
    expect(known.size).toBeGreaterThan(30);
  });

  it("does not save up spawns when no spawn point is free", () => {
    const empty = { ...map, spawnPoints: [] };
    const rng = createRandom(4);
    const waited = run(
      createWorld(empty, createRandom(1)),
      waveParams(0).spawnInterval * 3,
      rng,
    );
    expect(waited.zombies).toHaveLength(0);
    expect(waited.spawnTimer).toBe(0);
    const open = stepWorld({ ...waited, map }, NO_INPUT, STEP, rng);
    expect(open.zombies.length).toBeGreaterThanOrEqual(1);
    expect(open.spawnTimer).toBeGreaterThan(waveParams(0).spawnInterval - 0.1);
  });

  it("gives the same world for the same seed", () => {
    const a = run(createWorld(map, createRandom(1)), 20, createRandom(8), {
      x: 0.3,
      y: 0.5,
    });
    const b = run(createWorld(map, createRandom(1)), 20, createRandom(8), {
      x: 0.3,
      y: 0.5,
    });
    expect(a).toEqual(b);
  });

  it("does not spawn a zombie within the minimum distance of the hearse", () => {
    let world = createWorld(map, createRandom(1));
    const rng = createRandom(6);
    const known = new Set<number>();
    for (let i = 0; i < 60 * 60; i += 1) {
      world = stepWorld(world, { x: 0, y: 0.6 }, STEP, rng);
      // Zombies that jump out of a lost coffin land next to the hearse. They are no spawns.
      const jumped = world.events.some((event) => event.type === "coffinLost");
      for (const zombie of world.zombies) {
        if (!known.has(zombie.id)) {
          known.add(zombie.id);
          if (jumped) {
            continue;
          }
          expect(
            Math.hypot(zombie.x - world.hearse.x, zombie.z - world.hearse.z),
          ).toBeGreaterThanOrEqual(CONFIG.spawnMinDistance - 0.2);
        }
      }
    }
    expect(known.size).toBeGreaterThan(5);
  });
});

/** A distance ahead of the hearse where a zombie touches the front circle. */
const TOUCH_AHEAD =
  CONFIG.collision.colliderOffset +
  CONFIG.collision.colliderRadius +
  CONFIG.hit.zombieRadius -
  0.3;

const AHEAD_ID = 1000;

/** A walking zombie `metres` in front of the hearse. */
function zombieAhead(world: World, metres: number): World {
  const { x, z, heading } = world.hearse;
  const zombie = {
    id: AHEAD_ID,
    x: x + Math.sin(heading) * metres,
    z: z + Math.cos(heading) * metres,
    heading: 0,
    speed: 0,
    state: "walking" as const,
    side: 0,
    goalX: x,
    goalZ: z,
    goalLeft: 0,
  };
  return { ...world, zombies: [zombie], nextId: AHEAD_ID + 1 };
}

describe("hits in stepWorld", () => {
  it("pops a zombie and adds 1 to the score when the hearse drives into it", () => {
    let world = zombieAhead(createWorld(map, createRandom(1)), 4);
    const rng = createRandom(1);
    const hits: unknown[] = [];
    for (let i = 0; i < 60; i += 1) {
      world = stepWorld(world, { x: 0, y: 1 }, STEP, rng);
      hits.push(...world.events.filter((event) => event.type === "zombieHit"));
    }
    expect(hits).toHaveLength(1);
    expect(world.score).toBe(1);
    expect(world.zombies.some((zombie) => zombie.id === AHEAD_ID)).toBe(false);
  });

  it("keeps the popped zombie in the list for one step, then removes it", () => {
    let world = zombieAhead(createWorld(map, createRandom(1)), 4);
    const rng = createRandom(1);
    let popStep: World | null = null;
    for (let i = 0; i < 60 && popStep === null; i += 1) {
      world = stepWorld(world, { x: 0, y: 1 }, STEP, rng);
      if (world.events.some((event) => event.type === "zombieHit")) {
        popStep = world;
      }
    }
    expect(popStep?.zombies.find((z) => z.id === AHEAD_ID)?.state).toBe(
      "popped",
    );
    const after = stepWorld(popStep ?? world, { x: 0, y: 1 }, STEP, rng);
    expect(after.zombies.some((zombie) => zombie.id === AHEAD_ID)).toBe(false);
    expect(after.events.some((event) => event.type === "zombieHit")).toBe(
      false,
    );
    expect(after.score).toBe(1);
  });

  it("does not stop the hearse: it keeps 95 % of its speed for a hit", () => {
    let world = createWorld(map, createRandom(1));
    world = { ...world, hearse: { ...world.hearse, speed: 8 } };
    world = zombieAhead(world, TOUCH_AHEAD);
    const stepped = stepWorld(world, { x: 0, y: 1 }, STEP, createRandom(1));
    const free = stepWorld(
      { ...world, zombies: [] },
      { x: 0, y: 1 },
      STEP,
      createRandom(1),
    );
    expect(stepped.score).toBe(1);
    expect(stepped.hearse.speed).toBeCloseTo(
      free.hearse.speed * CONFIG.hit.speedFactor,
      9,
    );
  });

  it("pushes a zombie aside, with no score, when the hearse is slow", () => {
    let world = zombieAhead(createWorld(map, createRandom(1)), TOUCH_AHEAD);
    world = { ...world, hearse: { ...world.hearse, speed: 1 } };
    const stepped = stepWorld(world, NO_INPUT, STEP, createRandom(1));
    expect(stepped.score).toBe(0);
    expect(stepped.events.filter((e) => e.type === "zombieHit")).toEqual([]);
    const zombie = stepped.zombies[0];
    expect(zombie?.state).toBe("walking");
    expect(
      Math.hypot(
        (zombie?.x ?? 0) -
          stepped.hearse.x -
          Math.sin(stepped.hearse.heading) * CONFIG.collision.colliderOffset,
        (zombie?.z ?? 0) -
          stepped.hearse.z -
          Math.cos(stepped.hearse.heading) * CONFIG.collision.colliderOffset,
      ),
    ).toBeGreaterThanOrEqual(
      CONFIG.collision.colliderRadius + CONFIG.hit.zombieRadius - 1e-6,
    );
  });
});

describe("graves in stepWorld", () => {
  const first = map.graves[0];
  if (first === undefined) {
    throw new Error("No grave.");
  }
  const grave = first;
  /** The hearse 3 m north of the grave (row 0), heading south (+z), at this speed. */
  function approach(speed: number): World {
    const world = createWorld(map, createRandom(1));
    return {
      ...world,
      hearse: { x: grave.x, z: grave.z - 3, heading: 0, speed },
    };
  }

  it("starts with all graves standing", () => {
    const world = createWorld(map, createRandom(1));
    expect(world.graves).toHaveLength(map.graves.length);
    expect(world.graves.every((item) => item.state === "standing")).toBe(true);
  });

  it("breaks a grave at 10 m/s, sends one event, keeps 75 % of the speed and drives on", () => {
    let world = approach(10);
    const events: unknown[] = [];
    const rng = createRandom(1);
    let speedAtBreak = 0;
    for (let i = 0; i < 30; i += 1) {
      world = stepWorld(world, { x: 0, y: -1 }, STEP, rng);
      const broke = world.events.filter((e) => e.type === "graveBroken");
      if (broke.length > 0 && speedAtBreak === 0) {
        speedAtBreak = world.hearse.speed;
      }
      events.push(...broke);
    }
    expect(
      events.filter((event) => (event as { id: number }).id === grave.id),
    ).toEqual([{ type: "graveBroken", id: grave.id, x: grave.x, z: grave.z }]);
    expect(world.graves[grave.id]?.state).toBe("broken");
    // The hearse passed the grave.
    expect(world.hearse.z).toBeGreaterThan(grave.z);
    expect(speedAtBreak).toBeCloseTo(7.5, 6);
    expect(world.hearse.speed).toBeGreaterThan(7);
  });

  it("keeps the broken grave broken and not in the way", () => {
    const world = approach(10);
    const first = run(world, 0.6, createRandom(1), { x: 0, y: -1 });
    const back = {
      ...first,
      hearse: { x: grave.x, z: grave.z - 3, heading: 0, speed: 8 },
    };
    const second = run(back, 0.6, createRandom(1), { x: 0, y: -1 });
    expect(second.hearse.z).toBeGreaterThan(grave.z + 1);
    expect(second.events.some((e) => e.type === "bump")).toBe(false);
  });

  it("does not break a grave at 2 m/s", () => {
    let world = approach(2);
    const rng = createRandom(1);
    for (let i = 0; i < 120; i += 1) {
      world = stepWorld(world, { x: 0, y: -0.2 }, STEP, rng);
      expect(world.events.some((e) => e.type === "graveBroken")).toBe(false);
    }
    expect(world.graves[grave.id]?.state).toBe("standing");
  });

  it("never breaks the target grave", () => {
    let world: World = {
      ...approach(10),
      delivery: { ...approach(10).delivery, targetGraveId: grave.id },
    };
    const rng = createRandom(1);
    for (let i = 0; i < 30; i += 1) {
      world = stepWorld(world, { x: 0, y: -1 }, STEP, rng);
    }
    expect(world.graves[grave.id]?.state).toBe("standing");
  });

  it("lets the zombies walk through the rubble of a broken grave", () => {
    const broken = createWorld(map, createRandom(1)).graves.map((item) =>
      item.id === grave.id ? { ...item, state: "broken" as const } : item,
    );
    expect(blocked(map, grave.x, grave.z, broken)).toBe(false);
    expect(blocked(map, grave.x, grave.z)).toBe(true);
  });
});

describe("wall contact in stepWorld", () => {
  it("gives one bump event for a head-on hit and no step with speed 0 twice in a row", () => {
    let world = createWorld(map, createRandom(1));
    world = {
      ...world,
      hearse: {
        x: map.bounds.maxX - 8,
        z: 0,
        heading: Math.PI / 2,
        speed: 10,
      },
    };
    const rng = createRandom(1);
    let bumps = 0;
    let zeroRun = 0;
    for (let i = 0; i < 180; i += 1) {
      world = stepWorld(world, { x: 1, y: 0 }, STEP, rng);
      bumps += world.events.filter((e) => e.type === "bump").length;
      zeroRun = world.hearse.speed === 0 ? zeroRun + 1 : 0;
      expect(zeroRun).toBeLessThanOrEqual(1);
    }
    expect(bumps).toBeGreaterThanOrEqual(1);
    expect(world.hearse.x).toBeLessThanOrEqual(map.bounds.maxX - 1 + 1e-6);
  });
});

describe("delivery in stepWorld", () => {
  /** A world with the hearse standing at a place. */
  function standingAt(world: World, x: number, z: number): World {
    return { ...world, hearse: { x, z, heading: 0, speed: 0 } };
  }

  it("starts with the coffin at the chapel and a target grave", () => {
    const world = createWorld(map, createRandom(1));
    expect(world.delivery.coffin).toBe("atChapel");
    expect(world.delivery.targetGraveId).not.toBeNull();
    expect(world.round.timeLeft).toBe(CONFIG.round.seconds);
  });

  it("loads the coffin at the pickup zone, then delivers it for +5", () => {
    const rng = createRandom(1);
    let world = createWorld(map, rng);
    const zone = pickupZone(map);
    world = run(standingAt(world, zone.x, zone.z), 1, rng);
    expect(world.delivery.coffin).toBe("inHearse");
    const target = world.graves.find(
      (grave) => grave.id === world.delivery.targetGraveId,
    );
    expect(target).toBeDefined();
    // Stand 2 m beside the grave: inside the grave zone, outside the grave circle.
    world = run(
      standingAt(world, (target?.x ?? 0) + 2, target?.z ?? 0),
      1,
      rng,
    );
    expect(world.delivery.deliveries).toBe(1);
    expect(world.delivery.coffin).toBe("atChapel");
    expect(world.score).toBe(CONFIG.delivery.points);
    expect(world.popped).toBe(0);
    expect(world.delivery.targetGraveId).not.toBe(target?.id);
  });

  it("sends the delivery events in the step that they happen", () => {
    const rng = createRandom(1);
    let world = createWorld(map, rng);
    const zone = pickupZone(map);
    world = standingAt(world, zone.x, zone.z);
    const types: string[] = [];
    for (let i = 0; i < 40; i += 1) {
      world = stepWorld(world, NO_INPUT, STEP, rng);
      types.push(...world.events.map((event) => event.type));
    }
    expect(types).toEqual(["coffinLoaded"]);
  });
});

describe("round in stepWorld", () => {
  it("ends after 60 s with deliveries, zombies popped and the score", () => {
    const rng = createRandom(1);
    let world: World = {
      ...createWorld(map, rng),
      popped: 3,
      score: 3 + 2 * CONFIG.delivery.points,
    };
    world = {
      ...world,
      delivery: { ...world.delivery, deliveries: 2 },
    };
    const ends: unknown[] = [];
    for (let i = 0; i < CONFIG.round.seconds / STEP + 30; i += 1) {
      world = stepWorld(world, NO_INPUT, STEP, rng);
      ends.push(...world.events.filter((event) => event.type === "roundEnded"));
    }
    expect(world.round.phase).toBe("ended");
    expect(world.popped).toBeGreaterThan(0);
    expect(ends).toHaveLength(1);
    expect(world.round.result).toEqual({
      deliveries: 2,
      popped: 3,
      // The still hearse may lose a coffin to zombies inside: the score stays at 0 or more.
      score: world.score,
    });
    expect(world.score).toBeLessThanOrEqual(13);
    expect(world.score).toBeGreaterThanOrEqual(0);
  });

  it("changes nothing and gives no events after the end", () => {
    const rng = createRandom(1);
    const ended = run(createWorld(map, rng), CONFIG.round.seconds + 1, rng);
    expect(ended.round.phase).toBe("ended");
    const after = stepWorld(ended, { x: 0, y: 1 }, STEP, rng);
    expect(after.events).toEqual([]);
    expect(after.time).toBe(ended.time);
    expect(after.hearse).toEqual(ended.hearse);
    expect(after.zombies).toEqual(ended.zombies);
  });
});

describe("zombies inside in stepWorld", () => {
  /** A still hearse in the open, with these zombies beside it (no other zombies). */
  function still(
    sides: number[],
    coffin: "atChapel" | "inHearse" = "atChapel",
  ) {
    const start = createWorld(map, createRandom(1));
    const { x, z } = start.hearse;
    const zombies = sides.map((side, index) => ({
      id: 2000 + index,
      x: x + side * 1.5,
      z: z + index * 0.2,
      heading: 0,
      speed: 0,
      state: "walking" as const,
      side: 0,
      goalX: x + side * 1.5,
      goalZ: z,
      goalLeft: 0,
    }));
    return longRound({
      ...start,
      zombies,
      nextId: 3000,
      delivery: { ...start.delivery, coffin },
    });
  }

  it("a zombie climbs into a still hearse: it leaves the list, inside is 1", () => {
    let world = still([1]);
    const events: string[] = [];
    for (let i = 0; i < 60; i += 1) {
      world = stepWorld(world, NO_INPUT, STEP, createRandom(2));
      events.push(...world.events.map((event) => event.type));
    }
    expect(world.climb.inside).toBe(1);
    expect(world.zombies.some((zombie) => zombie.id === 2000)).toBe(false);
    expect(events).toContain("zombieClimbedIn");
  });

  it("each zombie inside lowers the top speed by 8 %", () => {
    const base = still([]);
    const full = run(base, 2, createRandom(2), { x: 0, y: 1 });
    const loaded = run(
      { ...base, climb: { ...base.climb, inside: 2 } },
      2,
      createRandom(2),
      { x: 0, y: 1 },
    );
    expect(full.hearse.speed).toBeCloseTo(CONFIG.hearse.maxSpeed, 6);
    expect(loaded.hearse.speed).toBeCloseTo(
      CONFIG.hearse.maxSpeed * (1 - 2 * CONFIG.climb.topSpeedLossEach),
      6,
    );
  });

  it("at 3 inside the coffin goes back to the chapel and the score loses 3", () => {
    let world = still([1, -1, 1], "inHearse");
    world = { ...world, score: 10 };
    let lost = 0;
    for (let i = 0; i < 60; i += 1) {
      world = stepWorld(world, NO_INPUT, STEP, createRandom(2));
      lost += world.events.filter(
        (event) => event.type === "coffinLost",
      ).length;
    }
    expect(lost).toBe(1);
    expect(world.delivery.coffin).toBe("atChapel");
    expect(world.score).toBe(7);
    expect(world.climb.inside).toBe(0);
    const near = world.zombies.filter(
      (zombie) =>
        zombie.state === "walking" &&
        Math.hypot(zombie.x - world.hearse.x, zombie.z - world.hearse.z) <
          CONFIG.climb.jumpOutRadius + 0.5,
    );
    expect(near.length).toBeGreaterThanOrEqual(3);
  });

  it("the score does not go below 0", () => {
    let world = still([1, -1, 1], "inHearse");
    for (let i = 0; i < 40; i += 1) {
      world = stepWorld(world, NO_INPUT, STEP, createRandom(2));
    }
    expect(world.score).toBe(0);
  });

  it("a fast hearse pops the zombie and nothing climbs in", () => {
    let world = zombieAhead(createWorld(map, createRandom(1)), 4);
    world = longRound({
      ...world,
      hearse: { ...world.hearse, speed: 8 },
    });
    world = run(world, 1, createRandom(2), { x: 0, y: 1 });
    expect(world.climb.inside).toBe(0);
    expect(world.score).toBeGreaterThanOrEqual(1);
  });

  it("speed shakes one zombie out and it pops (+1)", () => {
    const base = still([]);
    let world = {
      ...base,
      climb: { ...base.climb, inside: 1 },
      hearse: { ...base.hearse, speed: 9 },
    };
    const before = world.score;
    let thrown = 0;
    for (let i = 0; i < 100; i += 1) {
      world = stepWorld(world, { x: 0, y: 0 }, STEP, createRandom(2));
      // Keep the speed: the test is about the shake time.
      world = { ...world, hearse: { ...world.hearse, speed: 9 } };
      thrown += world.events.filter(
        (event) => event.type === "zombieThrownOut",
      ).length;
    }
    expect(thrown).toBe(1);
    expect(world.climb.inside).toBe(0);
    expect(world.score).toBeGreaterThanOrEqual(before + 1);
    expect(world.popped).toBeGreaterThanOrEqual(1);
  });

  it("pickup still works with zombies inside", () => {
    const base = still([]);
    const zone = pickupZone(map);
    const world = run(
      {
        ...base,
        climb: { ...base.climb, inside: 2 },
        hearse: { x: zone.x, z: zone.z, heading: 0, speed: 0 },
      },
      CONFIG.delivery.pickupSeconds + 0.2,
      createRandom(2),
    );
    expect(world.delivery.coffin).toBe("inHearse");
  });
});

describe("power-ups in the world", () => {
  /** A world with no zombies, no boxes and one fixed box ahead of the hearse (heading 0). */
  function withBoxAhead(kind: "boost" | "flame"): World {
    const base = createWorld(map, createRandom(1));
    return longRound({
      ...base,
      zombies: [],
      hearse: { x: 0, z: 0, heading: 0, speed: 0 },
      powerUps: placeBox(
        { ...base.powerUps, boxes: [], respawns: [] },
        0,
        CONFIG.powerUps.aheadDistance,
        kind,
      ),
    });
  }

  /** A walking zombie at a place. */
  function addZombie(world: World, x: number, z: number): World {
    const id = world.nextId;
    return {
      ...world,
      nextId: id + 1,
      zombies: [
        ...world.zombies,
        {
          id,
          x,
          z,
          heading: 0,
          speed: 0,
          state: "walking",
          side: 0,
          goalX: x,
          goalZ: z,
          goalLeft: 0,
        },
      ],
    };
  }

  it("starts a round with boxCount boxes and no power-up", () => {
    const world = createWorld(map, createRandom(1));
    expect(world.powerUps.boxes).toHaveLength(CONFIG.powerUps.boxCount);
    expect(world.powerUps.active).toBeNull();
  });

  it("takes a box in front of the hearse and runs the flame time out", () => {
    let world = withBoxAhead("flame");
    const taken: unknown[] = [];
    for (let i = 0; i < 180 && taken.length === 0; i += 1) {
      // Input y = -1 asks for heading 0 (+z), where the box stands.
      world = stepWorld(world, { x: 0, y: -1 }, STEP, createRandom(2));
      taken.push(...world.events.filter((event) => event.type === "boxTaken"));
    }
    expect(taken).toEqual([
      { type: "boxTaken", id: world.powerUps.nextId - 1, powerUp: "flame" },
    ]);
    expect(world.powerUps.active?.type).toBe("flame");
    world = run(world, CONFIG.powerUps.flame.seconds + 0.2, createRandom(2));
    expect(world.powerUps.active).toBeNull();
  });

  it("the flame pops a zombie in the cone without contact, +1, with cause flame", () => {
    let world = withBoxAhead("flame");
    world = {
      ...world,
      powerUps: {
        ...world.powerUps,
        active: { type: "flame", secondsLeft: 3 },
        boxes: [],
      },
    };
    const muzzle = CONFIG.powerUps.flame.muzzle;
    world = addZombie(world, 0, muzzle + 2);
    const zombieId = world.nextId - 1;
    const scoreBefore = world.score;
    const poppedBefore = world.popped;
    world = stepWorld(world, NO_INPUT, STEP, createRandom(2));
    expect(world.score).toBe(scoreBefore + CONFIG.score.pop);
    expect(world.popped).toBe(poppedBefore + 1);
    expect(world.events).toContainEqual({
      type: "zombieHit",
      id: zombieId,
      x: 0,
      z: muzzle + 2,
      cause: "flame",
    });
    expect(world.zombies.find((z) => z.id === zombieId)?.state).toBe("popped");
  });

  it("the flame leaves a zombie outside the cone alone", () => {
    let world = withBoxAhead("flame");
    world = {
      ...world,
      powerUps: {
        ...world.powerUps,
        active: { type: "flame", secondsLeft: 3 },
        boxes: [],
      },
    };
    world = addZombie(world, 6, 3);
    const before = world.score;
    world = stepWorld(world, NO_INPUT, STEP, createRandom(2));
    expect(world.score).toBe(before);
    expect(
      world.events.filter((event) => event.type === "zombieHit"),
    ).toHaveLength(0);
  });

  it("a boost raises the top speed by topSpeedFactor", () => {
    const base = withBoxAhead("boost");
    const plain = run(
      { ...base, powerUps: { ...base.powerUps, boxes: [] } },
      3,
      createRandom(2),
      { x: 0, y: -1 },
    );
    const boosted = run(
      {
        ...base,
        powerUps: {
          ...base.powerUps,
          boxes: [],
          active: { type: "boost", secondsLeft: 9 },
        },
      },
      3,
      createRandom(2),
      { x: 0, y: -1 },
    );
    expect(plain.hearse.speed).toBeCloseTo(CONFIG.hearse.maxSpeed, 6);
    expect(boosted.hearse.speed).toBeCloseTo(
      CONFIG.hearse.maxSpeed * CONFIG.powerUps.boost.topSpeedFactor,
      6,
    );
  });

  it("a boost turns faster than no boost", () => {
    const base = withBoxAhead("boost");
    const start = {
      ...base,
      powerUps: { ...base.powerUps, boxes: [] },
      hearse: { x: 0, z: 0, heading: 0, speed: 8 },
    };
    const boostedStart = {
      ...start,
      powerUps: {
        ...start.powerUps,
        active: { type: "boost" as const, secondsLeft: 9 },
      },
    };
    const turn = (world: World): number =>
      Math.abs(run(world, 0.2, createRandom(2), { x: 1, y: 0 }).hearse.heading);
    // Input right: a heading of PI/2 is wanted. The boost reaches more of it in the same time.
    expect(turn(boostedStart)).toBeGreaterThan(turn(start) * 1.3);
  });

  it("is the same with the same seed", () => {
    const a = run(
      longRound(createWorld(map, createRandom(5))),
      4,
      createRandom(6),
      { x: 0, y: -1 },
    );
    const b = run(
      longRound(createWorld(map, createRandom(5))),
      4,
      createRandom(6),
      { x: 0, y: -1 },
    );
    expect(a.powerUps).toEqual(b.powerUps);
    expect(a.score).toBe(b.score);
  });
});
