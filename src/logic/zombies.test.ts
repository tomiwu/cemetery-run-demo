import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import { pushOut } from "./collision";
import { buildMap } from "./map";
import { createRandom } from "./random";
import { waveParams } from "./waves";
import {
  aliveCount,
  spawnZombie,
  stepZombies,
  type Zombie,
  type ZombieWorld,
} from "./zombies";

const map = buildMap(CONFIG.map);
const SETTINGS = {
  speed: waveParams(0).speed,
  maxAlive: waveParams(0).maxAlive,
};
const FAR = { x: 0, z: map.hearseStart.z };

function worldWith(zombies: Zombie[] = [], hearse = FAR): ZombieWorld {
  return { map, hearse, zombies, nextId: zombies.length + 1 };
}

function walker(x: number, z: number, id = 1): Zombie {
  return {
    id,
    x,
    z,
    heading: 0,
    speed: SETTINGS.speed,
    state: "walking",
    side: 0,
    goalX: x,
    goalZ: z,
    goalLeft: 0,
  };
}

function isInView(
  zombie: Zombie | null,
  hearse: { x: number; z: number },
): boolean {
  if (zombie === null) {
    return false;
  }
  const view = CONFIG.zombie.view;
  const ahead = hearse.z - zombie.z;
  return (
    ahead >= view.near &&
    ahead <= view.far &&
    Math.abs(zombie.x - hearse.x) <= view.halfWidth
  );
}

describe("spawnZombie", () => {
  it("puts a walking zombie on a spawn point with the wave speed", () => {
    const zombie = spawnZombie(worldWith(), createRandom(1), {
      ...SETTINGS,
      speed: 1.45,
    });
    expect(zombie).not.toBeNull();
    expect(zombie?.state).toBe("walking");
    expect(zombie?.speed).toBe(1.45);
    expect(zombie?.id).toBe(1);
    const onPoint = map.spawnPoints.some(
      (p) => p.x === zombie?.x && p.z === zombie.z,
    );
    const inBand = isInView(zombie, worldWith().hearse);
    expect(onPoint || inBand).toBe(true);
  });

  it("puts most spawns in the band that the camera sees", () => {
    const world = worldWith();
    const random = createRandom(5);
    let seen = 0;
    for (let i = 0; i < 200; i += 1) {
      if (isInView(spawnZombie(world, random, SETTINGS), world.hearse)) {
        seen += 1;
      }
    }
    expect(seen).toBeGreaterThan(100);
  });

  it("gives the same zombie for the same seed", () => {
    expect(spawnZombie(worldWith(), createRandom(4), SETTINGS)).toEqual(
      spawnZombie(worldWith(), createRandom(4), SETTINGS),
    );
  });

  it("never spawns within the minimum distance of the hearse", () => {
    const random = createRandom(9);
    for (const point of map.spawnPoints) {
      const world = worldWith([], { x: point.x + 1, z: point.z - 1 });
      for (let i = 0; i < 40; i += 1) {
        const zombie = spawnZombie(world, random, SETTINGS);
        if (zombie !== null) {
          expect(
            Math.hypot(zombie.x - world.hearse.x, zombie.z - world.hearse.z),
          ).toBeGreaterThanOrEqual(CONFIG.spawnMinDistance);
        }
      }
    }
  });

  it("never spawns in a keep-out zone", () => {
    const first = map.spawnPoints[0];
    expect(first).toBeDefined();
    const zone = { x: first?.x ?? 0, z: first?.z ?? 0, r: 3 };
    const world = { ...worldWith(), keepOut: [zone] };
    const random = createRandom(2);
    let spawned = 0;
    for (let i = 0; i < 200; i += 1) {
      const zombie = spawnZombie(world, random, SETTINGS);
      if (zombie !== null) {
        spawned += 1;
        expect(
          Math.hypot(zombie.x - zone.x, zombie.z - zone.z),
        ).toBeGreaterThan(zone.r);
      }
    }
    expect(spawned).toBeGreaterThan(100);
  });

  it("does not spawn when no point is free", () => {
    const first = map.spawnPoints[0];
    expect(first).toBeDefined();
    const world: ZombieWorld = {
      map: { ...map, spawnPoints: first ? [first] : [] },
      hearse: { x: (first?.x ?? 0) + 2, z: first?.z ?? 0 },
      zombies: [],
      nextId: 1,
    };
    expect(spawnZombie(world, createRandom(1), SETTINGS)).toBeNull();
  });

  it("does not spawn above the maximum number of walking zombies", () => {
    const crowd = Array.from({ length: SETTINGS.maxAlive }, (_, i) =>
      walker(0, 0, i + 1),
    );
    expect(spawnZombie(worldWith(crowd), createRandom(1), SETTINGS)).toBeNull();
  });

  it("does not count popped zombies as alive", () => {
    const crowd: Zombie[] = Array.from(
      { length: SETTINGS.maxAlive },
      (_, i) => ({ ...walker(0, 0, i + 1), state: "popped" as const }),
    );
    expect(aliveCount(crowd)).toBe(0);
    expect(
      spawnZombie(worldWith(crowd), createRandom(1), SETTINGS),
    ).not.toBeNull();
  });

  it("prefers a spawn point with no zombie on it", () => {
    const [busy, ...rest] = map.spawnPoints;
    expect(busy).toBeDefined();
    const on = walker(busy?.x ?? 0, busy?.z ?? 0);
    const random = createRandom(3);
    for (let i = 0; i < 100; i += 1) {
      const zombie = spawnZombie(worldWith([on]), random, SETTINGS);
      const onRest = rest.some((p) => p.x === zombie?.x && p.z === zombie.z);
      expect(onRest || isInView(zombie, worldWith().hearse)).toBe(true);
    }
  });
});

describe("stepZombies: chase", () => {
  it("walks a zombie within the chase radius toward the hearse", () => {
    const hearse = { x: 10, z: -5 };
    const start = walker(10 - 8, -5 - 6, 1);
    const [moved] = stepZombies(
      worldWith([start], hearse),
      0.1,
      createRandom(1),
    );
    expect(moved).toBeDefined();
    const before = Math.hypot(hearse.x - start.x, hearse.z - start.z);
    const after = Math.hypot(
      hearse.x - (moved?.x ?? 0),
      hearse.z - (moved?.z ?? 0),
    );
    expect(before).toBeLessThan(CONFIG.zombie.chaseRadius);
    expect(after).toBeCloseTo(before - SETTINGS.speed * 0.1, 6);
    // The heading points at the hearse.
    expect(moved?.heading).toBeCloseTo(
      Math.atan2(hearse.x - start.x, hearse.z - start.z),
      6,
    );
  });

  it("stops a chasing zombie outside the hull of a stopped hearse", () => {
    const hearse = { x: 10, z: -5, heading: 0, speed: 0 };
    let zombies = [walker(10 + 1.6, -5, 1)];
    for (let i = 0; i < 30; i += 1) {
      zombies = stepZombies(worldWith(zombies, hearse), 0.1, createRandom(1));
    }
    const limit =
      CONFIG.collision.colliderRadius +
      CONFIG.zombie.radius +
      CONFIG.zombie.hullGap;
    for (const offset of [
      CONFIG.collision.colliderOffset,
      -CONFIG.collision.colliderOffset,
    ]) {
      expect(
        Math.hypot(
          (zombies[0]?.x ?? 0) - hearse.x,
          (zombies[0]?.z ?? 0) - (hearse.z + offset),
        ),
      ).toBeGreaterThanOrEqual(limit - 0.05);
    }
  });

  it("chases a hearse that moves: the zombie follows it around", () => {
    let zombies = [walker(0, 0)];
    let hearse = { x: 10, z: 0 };
    const rng = createRandom(1);
    for (let i = 0; i < 60; i += 1) {
      zombies = stepZombies(worldWith(zombies, hearse), 1 / 60, rng);
    }
    const afterEast = zombies[0];
    expect(afterEast?.x ?? 0).toBeGreaterThan(0.9);
    hearse = { x: afterEast?.x ?? 0, z: -12 };
    for (let i = 0; i < 60; i += 1) {
      zombies = stepZombies(worldWith(zombies, hearse), 1 / 60, rng);
    }
    expect(zombies[0]?.z ?? 0).toBeLessThan(-0.9);
  });

  it("does not walk to the chapel when the hearse is near the chapel but the zombie is not", () => {
    // The zombie is far from the hearse, so it wanders: it must not head for the chapel door.
    const door = { x: map.chapel.x, z: map.chapel.z + map.chapel.depth / 2 };
    const hearse = { x: 0, z: map.hearseStart.z };
    const start = walker(15, 25);
    const rng = createRandom(5);
    let zombies = [start];
    let closer = 0;
    let steps = 0;
    for (let i = 0; i < 60 * 40; i += 1) {
      zombies = stepZombies(worldWith(zombies, hearse), 1 / 60, rng);
      steps += 1;
      const z = zombies[0];
      if (z !== undefined) {
        // Every step count if the zombie moves nearer to the door than before.
        const d = Math.hypot(z.x - door.x, z.z - door.z);
        const d0 = Math.hypot(start.x - door.x, start.z - door.z);
        if (d < d0 - 20) {
          closer += 1;
        }
      }
    }
    expect(steps).toBe(60 * 40);
    // A wanderer that was sent to the door would be 20 m nearer for most of the 40 s.
    expect(closer).toBeLessThan(steps / 2);
  });
});

describe("stepZombies: wander", () => {
  const far = { x: 0, z: 1000 };

  it("picks a wander point and walks toward it when the hearse is far", () => {
    const start = walker(-14, -10);
    const [moved] = stepZombies(worldWith([start], far), 0.1, createRandom(3));
    expect(moved).toBeDefined();
    expect(moved?.goalLeft).toBeGreaterThanOrEqual(
      CONFIG.zombie.wanderSeconds.min - 0.1,
    );
    expect(moved?.goalLeft).toBeLessThanOrEqual(
      CONFIG.zombie.wanderSeconds.max,
    );
    const goal = Math.hypot(
      (moved?.goalX ?? 0) - start.x,
      (moved?.goalZ ?? 0) - start.z,
    );
    expect(goal).toBeGreaterThan(0);
    expect(
      Math.hypot((moved?.x ?? 0) - start.x, (moved?.z ?? 0) - start.z),
    ).toBeCloseTo(SETTINGS.speed * 0.1, 6);
  });

  it("keeps its wander point until the time is up, then picks a new one every 3 to 6 s", () => {
    let zombies = [walker(-14, -10)];
    const rng = createRandom(8);
    const goals: string[] = [];
    let last = "";
    const picks: number[] = [];
    for (let i = 0; i < 60 * 40; i += 1) {
      zombies = stepZombies(worldWith(zombies, far), 1 / 60, rng);
      const z = zombies[0];
      const key = `${String(z?.goalX)}/${String(z?.goalZ)}`;
      if (key !== last) {
        goals.push(key);
        picks.push(i / 60);
        last = key;
      }
    }
    expect(goals.length).toBeGreaterThanOrEqual(40 / 6 - 1);
    // A point never lasts more than 6 s.
    for (let i = 1; i < picks.length; i += 1) {
      expect((picks[i] ?? 0) - (picks[i - 1] ?? 0)).toBeLessThanOrEqual(
        CONFIG.zombie.wanderSeconds.max + 0.05,
      );
    }
  });

  it("stays inside the walls and out of obstacles while it wanders", () => {
    const rng = createRandom(12);
    let zombies = map.spawnPoints.map((p, i) => walker(p.x, p.z, i + 1));
    for (let i = 0; i < 60 * 60; i += 1) {
      zombies = stepZombies(worldWith(zombies, far), 1 / 60, rng);
      if (i % 30 === 0) {
        for (const z of zombies) {
          expect(z.x).toBeGreaterThan(map.bounds.minX);
          expect(z.x).toBeLessThan(map.bounds.maxX);
          expect(z.z).toBeGreaterThan(map.bounds.minZ);
          expect(z.z).toBeLessThan(map.bounds.maxZ);
          for (const shape of map.obstacles) {
            expect(
              pushOut({ x: z.x, z: z.z, r: CONFIG.zombie.radius }, shape),
            ).toBeNull();
          }
        }
      }
    }
    // They really walk around: they do not all stand still.
    const moved = zombies.filter(
      (z, i) =>
        Math.hypot(
          z.x - (map.spawnPoints[i]?.x ?? 0),
          z.z - (map.spawnPoints[i]?.z ?? 0),
        ) > 2,
    );
    expect(moved.length).toBeGreaterThan(zombies.length / 2);
  });

  it("changes from wander to chase when the hearse comes within the radius", () => {
    const start = walker(0, 0);
    const edge = CONFIG.zombie.chaseRadius;
    const outside = { x: edge + 1, z: 0 };
    const [wandering] = stepZombies(
      worldWith([start], outside),
      0.1,
      createRandom(2),
    );
    expect(wandering?.goalLeft).toBeGreaterThan(0);
    const inside = { x: edge - 1, z: 0 };
    const [chasing] = stepZombies(
      worldWith([start], inside),
      0.1,
      createRandom(2),
    );
    expect(chasing?.heading).toBeCloseTo(Math.PI / 2, 6);
    expect(chasing?.goalLeft).toBeLessThanOrEqual(0);
  });
});

describe("stepZombies: basics", () => {
  it("limits a long step", () => {
    const hearse = { x: 0, z: 0 };
    const [moved] = stepZombies(
      worldWith([walker(0, 5)], hearse),
      100,
      createRandom(1),
    );
    expect(5 - (moved?.z ?? 0)).toBeCloseTo(
      SETTINGS.speed * CONFIG.zombie.maxStepSeconds,
      6,
    );
  });

  it("ignores a negative step", () => {
    const hearse = { x: 0, z: 0 };
    const [moved] = stepZombies(
      worldWith([walker(0, 5)], hearse),
      -1,
      createRandom(1),
    );
    expect(moved?.z).toBe(5);
  });

  it("has no arrived state: a zombie at the chapel door keeps walking", () => {
    const door = { x: map.chapel.x, z: map.chapel.z + map.chapel.depth / 2 };
    const zombies = stepZombies(
      worldWith([walker(door.x, door.z + 1)], { x: 0, z: 1000 }),
      0.1,
      createRandom(1),
    );
    expect(zombies).toHaveLength(1);
    expect(zombies[0]?.state).toBe("walking");
  });

  it("removes popped zombies on the next step", () => {
    const popped: Zombie = { ...walker(0, -10), state: "popped" };
    expect(stepZombies(worldWith([popped]), 1, createRandom(1))).toEqual([]);
  });

  it("steps around a grave that is in the way", () => {
    const grave = map.obstacles.find((o) => o.kind === "circle");
    expect(grave?.kind).toBe("circle");
    if (grave?.kind !== "circle") {
      return;
    }
    // The hearse is behind the grave, so the straight way goes through the grave.
    const hearse = { x: grave.x, z: grave.z - 5 };
    const zombie = walker(
      grave.x,
      grave.z + grave.r + CONFIG.zombie.radius + 0.05,
    );
    const [moved] = stepZombies(
      worldWith([zombie], hearse),
      0.1,
      createRandom(1),
    );
    expect(moved).toBeDefined();
    expect(moved?.x !== zombie.x || moved.z !== zombie.z).toBe(true);
    for (const obstacle of map.obstacles) {
      expect(
        pushOut(
          { x: moved?.x ?? 0, z: moved?.z ?? 0, r: CONFIG.zombie.radius },
          obstacle,
        ),
      ).toBeNull();
    }
  });

  it("stays in place when every side step is blocked", () => {
    const blocked = {
      ...map,
      obstacles: [
        { kind: "box" as const, minX: -100, maxX: 100, minZ: -100, maxZ: 100 },
      ],
    };
    const world: ZombieWorld = {
      map: blocked,
      hearse: { x: 5, z: 5 },
      zombies: [walker(0, 0)],
      nextId: 2,
    };
    const [moved] = stepZombies(world, 0.1, createRandom(1));
    expect(moved?.x).toBe(0);
    expect(moved?.z).toBe(0);
  });
});
