import { CONFIG } from "../config";
import { pushOut, type Vec } from "./collision";
import type { Grave } from "./graves";
import type { CemeteryMap } from "./map";

/**
 * Zombies. A zombie within `CONFIG.zombie.chaseRadius` of the hearse walks toward it. Other
 * zombies wander between the graves: a new random point every few seconds. Heading is the angle
 * around the y axis, like the hearse: it points toward (sin, cos).
 */

export type ZombieState = "walking" | "popped";

export interface Zombie {
  id: number;
  x: number;
  z: number;
  heading: number;
  speed: number;
  state: ZombieState;
  /** The side (1 or -1) of the last step around an obstacle, or 0 when the way was free. */
  side: number;
  /** The wander point. Not used while the zombie chases the hearse. */
  goalX: number;
  goalZ: number;
  /** Seconds until the zombie picks a new wander point. 0 or less: pick one now. */
  goalLeft: number;
}

/** A round place where no zombie spawns (the pickup zone, the dug grave zone). */
export interface KeepOut extends Vec {
  r: number;
}

/** The part of the world that the zombie code reads. */
export interface ZombieWorld {
  map: CemeteryMap;
  hearse: Vec;
  zombies: readonly Zombie[];
  /** The id of the next zombie. */
  nextId: number;
  /** The graves. Zombies keep away from the standing ones. Missing means all stand. */
  graves?: readonly Grave[] | undefined;
  /** Places where no zombie spawns. */
  keepOut?: readonly KeepOut[] | undefined;
}

/** What a new zombie gets from the wave. */
export interface SpawnSettings {
  speed: number;
  maxAlive: number;
}

/** Side steps to try when the straight way is blocked, in turn order. */
const SIDE_STEPS = [Math.PI / 4, Math.PI / 2];

/** Number of zombies that walk. */
export function aliveCount(zombies: readonly Zombie[]): number {
  return zombies.filter((zombie) => zombie.state === "walking").length;
}

/**
 * A new zombie on a spawn point that is far enough from the hearse and outside the keep-out
 * places, or null when there is no such point or `maxAlive` zombies walk already. It prefers a
 * point with no other zombie close by.
 */
export function spawnZombie(
  world: ZombieWorld,
  rng: () => number,
  settings: SpawnSettings,
): Zombie | null {
  const alive = world.zombies.filter((zombie) => zombie.state === "walking");
  if (alive.length >= settings.maxAlive) {
    return null;
  }
  const keepOut = world.keepOut ?? [];
  const allowed = world.map.spawnPoints.filter(
    (point) =>
      Math.hypot(point.x - world.hearse.x, point.z - world.hearse.z) >=
        CONFIG.spawnMinDistance &&
      keepOut.every(
        (zone) =>
          Math.hypot(point.x - zone.x, point.z - zone.z) >
          zone.r + CONFIG.zombie.radius,
      ),
  );
  const apart = allowed.filter((point) =>
    alive.every(
      (zombie) =>
        Math.hypot(point.x - zombie.x, point.z - zombie.z) >=
        CONFIG.zombie.spawnSpacing,
    ),
  );
  const free = apart.length > 0 ? apart : allowed;
  const point = free[Math.floor(rng() * free.length)];
  if (point === undefined) {
    return null;
  }
  return {
    id: world.nextId,
    x: point.x,
    z: point.z,
    heading: rng() * Math.PI * 2 - Math.PI,
    speed: settings.speed,
    state: "walking",
    side: 0,
    goalX: point.x,
    goalZ: point.z,
    goalLeft: 0,
  };
}

/** True when a zombie at (x, z) would touch an obstacle or a standing grave. */
export function blocked(
  map: CemeteryMap,
  x: number,
  z: number,
  graves?: readonly Grave[],
): boolean {
  const body = { x, z, r: CONFIG.zombie.radius };
  if (map.obstacles.some((shape) => pushOut(body, shape) !== null)) {
    return true;
  }
  const standing = (
    graves ??
    map.graves.map((grave) => ({ ...grave, state: "standing" as const }))
  ).filter((grave) => grave.state === "standing");
  const r = CONFIG.map.graves.radius;
  return standing.some(
    (grave) =>
      pushOut(body, { kind: "circle", x: grave.x, z: grave.z, r }) !== null,
  );
}

/** A new random wander point near the zombie, inside the walls. */
function pickWanderGoal(
  zombie: Zombie,
  map: CemeteryMap,
  rng: () => number,
): { x: number; z: number; left: number } {
  const config = CONFIG.zombie;
  const angle = rng() * Math.PI * 2;
  const distance =
    config.wanderDistance.min +
    rng() * (config.wanderDistance.max - config.wanderDistance.min);
  const margin = config.wanderWallMargin;
  const { bounds } = map;
  const x = Math.min(
    Math.max(zombie.x + Math.sin(angle) * distance, bounds.minX + margin),
    bounds.maxX - margin,
  );
  const z = Math.min(
    Math.max(zombie.z + Math.cos(angle) * distance, bounds.minZ + margin),
    bounds.maxZ - margin,
  );
  const left =
    config.wanderSeconds.min +
    rng() * (config.wanderSeconds.max - config.wanderSeconds.min);
  return { x, z, left };
}

function stepZombie(
  zombie: Zombie,
  world: ZombieWorld,
  dt: number,
  rng: () => number,
): Zombie {
  const { map, graves, hearse } = world;
  const chasing =
    Math.hypot(hearse.x - zombie.x, hearse.z - zombie.z) <=
    CONFIG.zombie.chaseRadius;
  let goalX = zombie.goalX;
  let goalZ = zombie.goalZ;
  let goalLeft = zombie.goalLeft - dt;
  if (chasing) {
    // After the chase, the zombie picks a fresh wander point.
    goalLeft = 0;
  } else if (
    goalLeft <= 0 ||
    Math.hypot(goalX - zombie.x, goalZ - zombie.z) <= CONFIG.zombie.wanderArrive
  ) {
    const goal = pickWanderGoal(zombie, map, rng);
    goalX = goal.x;
    goalZ = goal.z;
    goalLeft = goal.left;
  }
  const target = chasing ? hearse : { x: goalX, z: goalZ };
  const wanted = Math.atan2(target.x - zombie.x, target.z - zombie.z);
  const length = zombie.speed * dt;
  // A zombie keeps its side while an obstacle is in the way, so it does not swing left and right.
  // At first, odd ids try the left side and even ids the right side, so a crowd spreads out.
  const side = zombie.side !== 0 ? zombie.side : zombie.id % 2 === 0 ? -1 : 1;
  const tries = [{ turn: 0, side: 0 }].concat(
    SIDE_STEPS.map((turn) => ({ turn: turn * side, side })),
    SIDE_STEPS.map((turn) => ({ turn: -turn * side, side: -side })),
  );
  for (const attempt of tries) {
    const heading = wanted + attempt.turn;
    const x = zombie.x + Math.sin(heading) * length;
    const z = zombie.z + Math.cos(heading) * length;
    if (!blocked(map, x, z, graves)) {
      return {
        ...zombie,
        x,
        z,
        heading,
        side: attempt.side,
        goalX,
        goalZ,
        goalLeft,
      };
    }
  }
  // Every way is blocked. A wandering zombie picks another point at once.
  return { ...zombie, goalX, goalZ, goalLeft: chasing ? goalLeft : 0 };
}

/**
 * One step of all zombies. Popped zombies leave the list at the start of the step, so a popped
 * zombie is in the result for one step only. `rng` picks the wander points.
 */
export function stepZombies(
  world: ZombieWorld,
  dtSeconds: number,
  rng: () => number,
): Zombie[] {
  const dt = Math.min(Math.max(dtSeconds, 0), CONFIG.zombie.maxStepSeconds);
  return world.zombies
    .filter((zombie) => zombie.state === "walking")
    .map((zombie) => stepZombie(zombie, world, dt, rng));
}
