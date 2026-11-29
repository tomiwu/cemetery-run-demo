import { CONFIG } from "../config";
import {
  resolveHearse,
  type BumpEvent,
  type GraveBrokenEvent,
} from "./collision";
import {
  breakGraves,
  createGraves,
  standingBodies,
  type Grave,
} from "./graves";
import {
  createDelivery,
  stepDelivery,
  type DeliveryEvent,
  type DeliveryState,
} from "./delivery";
import { initialHearse, stepHearse, type HearseState } from "./hearse";
import type { Vec2 } from "./input";
import type { CemeteryMap } from "./map";
import { resolveHits, type ZombieHitEvent } from "./hits";
import {
  createRound,
  stepRound,
  type RoundEndedEvent,
  type RoundState,
} from "./round";
import {
  blocked,
  spawnZombie,
  stepZombies,
  type Zombie,
  type ZombieArrivedEvent,
} from "./zombies";

export type WorldEvent =
  | ZombieArrivedEvent
  | ZombieHitEvent
  | BumpEvent
  | GraveBrokenEvent
  | DeliveryEvent
  | RoundEndedEvent;

/** The hearse settings of the logic step: the motion numbers and the knock-back decay. */
const HEARSE = { ...CONFIG.hearse, knockDecay: CONFIG.collision.knockDecay };

/** The whole state of a round. `main.ts` changes it only with `stepWorld`. */
export interface World {
  map: CemeteryMap;
  hearse: HearseState;
  /** The graves: standing or broken. They are not in `map.obstacles`. */
  graves: readonly Grave[];
  /** The coffin delivery loop. Its target grave never breaks. */
  delivery: DeliveryState;
  /** The round clock. After its end, `stepWorld` changes nothing. */
  round: RoundState;
  zombies: Zombie[];
  /** Seconds of play. */
  time: number;
  /** Seconds until the next spawn. */
  spawnTimer: number;
  nextId: number;
  /** Zombies popped so far. */
  popped: number;
  /** The score: 5 for each delivery and 1 for each zombie popped (PRD section 3). */
  score: number;
  /** The events of the last step only. */
  events: WorldEvent[];
}

export function createWorld(map: CemeteryMap, rng: () => number): World {
  const graves = createGraves(map);
  return {
    map,
    hearse: initialHearse(
      map.hearseStart.x,
      map.hearseStart.z,
      map.hearseStart.heading,
    ),
    graves,
    delivery: createDelivery(map, graves, rng),
    round: createRound(),
    zombies: [],
    time: 0,
    spawnTimer: CONFIG.spawn.baseInterval,
    nextId: 1,
    popped: 0,
    score: 0,
    events: [],
  };
}

/**
 * One logic step: hearse, collision, zombies, hits, delivery, spawn, clock. It returns the next
 * world. After the end of the round it returns the same world with no events.
 */
export function stepWorld(
  world: World,
  input: Vec2,
  dt: number,
  rng: () => number,
): World {
  if (world.round.phase === "ended") {
    return world.events.length === 0 ? world : { ...world, events: [] };
  }
  const resolved = resolveHearse(
    stepHearse(world.hearse, input, dt, HEARSE),
    dt,
    world.map.obstacles,
    world.map.bounds,
    standingBodies(world.graves, world.delivery.targetGraveId),
  );
  const driven = resolved.hearse;
  const graves = breakGraves(
    world.graves,
    resolved.events.flatMap((event) =>
      event.type === "graveBroken" ? [event.id] : [],
    ),
  );
  const moved = stepZombies({ ...world, graves, hearse: driven }, dt);
  const hits = resolveHits(driven, moved.zombies, (x, z) =>
    blocked(world.map, x, z, graves),
  );
  const hearse = hits.hearse;
  let zombies = hits.zombies;
  let nextId = world.nextId;
  let spawnTimer = world.spawnTimer - dt;
  if (spawnTimer <= 0) {
    const spawned = spawnZombie({ ...world, hearse, zombies }, rng);
    if (spawned !== null) {
      zombies = [...zombies, spawned];
      nextId += 1;
      spawnTimer += CONFIG.spawn.baseInterval;
    } else {
      // Try again at the next step. Do not save up spawns.
      spawnTimer = 0;
    }
  }
  const delivered = stepDelivery(
    world.delivery,
    hearse,
    world.map,
    graves,
    dt,
    rng,
  );
  const deliveredNow = delivered.state.deliveries - world.delivery.deliveries;
  const popped = world.popped + hits.events.length;
  const score =
    world.score + hits.scoreAdded + deliveredNow * CONFIG.delivery.points;
  const clock = stepRound(world.round, dt, {
    deliveries: delivered.state.deliveries,
    popped,
    score,
  });
  return {
    map: world.map,
    hearse,
    graves,
    delivery: delivered.state,
    round: clock.round,
    zombies,
    time: world.time + dt,
    spawnTimer,
    nextId,
    popped,
    score,
    events: [
      ...resolved.events,
      ...moved.events,
      ...hits.events,
      ...delivered.events,
      ...clock.events,
    ],
  };
}
