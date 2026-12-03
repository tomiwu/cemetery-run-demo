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
  createClimb,
  stepClimb,
  topSpeedFactor,
  type ClimbEvent,
  type ClimbState,
} from "./climb";
import {
  createDelivery,
  pickupZone,
  stepDelivery,
  type DeliveryEvent,
  type DeliveryState,
} from "./delivery";
import { initialHearse, stepHearse, type HearseState } from "./hearse";
import {
  createPowerUps,
  flamePops,
  hearseTuning,
  stepPowerUps,
  type BoxTakenEvent,
  type PowerUpState,
} from "./powerups";
import type { Vec2 } from "./input";
import type { CemeteryMap } from "./map";
import { resolveHits, type ZombieHitEvent } from "./hits";
import {
  createRound,
  stepRound,
  type RoundEndedEvent,
  type RoundState,
} from "./round";
import { waveAt, waveParams } from "./waves";
import {
  aliveCount,
  blocked,
  spawnZombie,
  stepZombies,
  type KeepOut,
  type Zombie,
} from "./zombies";

/** A new wave started. Wave 0 sends no event. */
export interface WaveStartedEvent {
  type: "waveStarted";
  wave: number;
}

export type WorldEvent =
  | WaveStartedEvent
  | ZombieHitEvent
  | BumpEvent
  | GraveBrokenEvent
  | DeliveryEvent
  | ClimbEvent
  | BoxTakenEvent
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
  /** The zombies inside the hearse (PRD D21). */
  climb: ClimbState;
  /** The power-up boxes and the active power-up (PRD D20). */
  powerUps: PowerUpState;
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

/** The places where no zombie spawns: the pickup zone and the zone of the dug grave. */
export function keepOutZones(
  map: CemeteryMap,
  graves: readonly Grave[],
  delivery: DeliveryState,
): KeepOut[] {
  const pickup = pickupZone(map);
  const zones: KeepOut[] = [
    { x: pickup.x, z: pickup.z, r: CONFIG.delivery.pickupRadius },
  ];
  const target = graves.find((grave) => grave.id === delivery.targetGraveId);
  if (target !== undefined) {
    zones.push({ x: target.x, z: target.z, r: CONFIG.delivery.graveRadius });
  }
  return zones;
}

/**
 * Spawn zombies until `minAlive` walk (PRD section 3: always many zombies). It stops early when
 * no spawn point is free.
 */
function fillToMinimum(
  world: Pick<World, "map" | "graves" | "delivery" | "nextId">,
  hearse: HearseState,
  zombies: Zombie[],
  wave: number,
  rng: () => number,
): { zombies: Zombie[]; nextId: number } {
  const params = waveParams(wave);
  const keepOut = keepOutZones(world.map, world.graves, world.delivery);
  let list = zombies;
  let nextId = world.nextId;
  while (aliveCount(list) < params.minAlive) {
    const spawned = spawnZombie(
      { map: world.map, hearse, zombies: list, nextId, keepOut },
      rng,
      params,
    );
    if (spawned === null) {
      break;
    }
    list = [...list, spawned];
    nextId += 1;
  }
  return { zombies: list, nextId };
}

export function createWorld(map: CemeteryMap, rng: () => number): World {
  const graves = createGraves(map);
  const delivery = createDelivery(map, graves, rng);
  const hearse = initialHearse(
    map.hearseStart.x,
    map.hearseStart.z,
    map.hearseStart.heading,
  );
  // The round starts with the horde already between the graves.
  const horde = fillToMinimum(
    { map, graves, delivery, nextId: 1 },
    hearse,
    [],
    0,
    rng,
  );
  return {
    map,
    hearse,
    graves,
    delivery,
    climb: createClimb(),
    // After the horde: the random numbers of the horde stay the same as before the boxes.
    powerUps: createPowerUps(map, rng),
    round: createRound(),
    zombies: horde.zombies,
    time: 0,
    spawnTimer: waveParams(0).spawnInterval,
    nextId: horde.nextId,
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
  // A boost: more top speed, tighter turns, a short drift.
  const tuning = hearseTuning(world.powerUps.active);
  const resolved = resolveHearse(
    stepHearse(world.hearse, input, dt, {
      ...HEARSE,
      // Each zombie inside lowers the top speed.
      maxSpeed:
        HEARSE.maxSpeed * tuning.speed * topSpeedFactor(world.climb.inside),
      turnRate: HEARSE.turnRate * tuning.turn,
      ...(tuning.drift === undefined ? {} : { drift: tuning.drift }),
    }),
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
  const moved = stepZombies({ ...world, graves, hearse: driven }, dt, rng);
  const hits = resolveHits(driven, moved, (x, z) =>
    blocked(world.map, x, z, graves),
  );
  const hearse = hits.hearse;
  // Boxes: the hearse takes a box and the flame burns the zombies in front of it.
  const boxes = stepPowerUps(world.powerUps, hearse, world.map, dt, rng);
  const flame = flamePops(boxes.state.active, hearse, hits.zombies);
  const time = world.time + dt;
  const wave = waveAt(time);
  const params = waveParams(wave);
  const climbed = stepClimb(
    world.climb,
    {
      hearse,
      zombies: flame.zombies,
      impacts: resolved.events.flatMap((event) =>
        event.type === "bump" ? [event.impact] : [],
      ),
      nextId: world.nextId,
      zombieSpeed: params.speed,
      isBlocked: (x, z) => blocked(world.map, x, z, graves),
    },
    dt,
  );
  let zombies = climbed.zombies;
  let nextId = climbed.nextId;
  let spawnTimer = world.spawnTimer - dt;
  if (spawnTimer <= 0) {
    const spawned = spawnZombie(
      {
        ...world,
        graves,
        hearse,
        zombies,
        nextId,
        keepOut: keepOutZones(world.map, graves, world.delivery),
      },
      rng,
      // Zombies inside count as alive: when they jump out, the horde stays within its maximum.
      { ...params, maxAlive: params.maxAlive - climbed.state.inside },
    );
    if (spawned !== null) {
      zombies = [...zombies, spawned];
      nextId += 1;
      spawnTimer += params.spawnInterval;
    } else {
      // Try again at the next step. Do not save up spawns.
      spawnTimer = 0;
    }
  }
  const stepped = stepDelivery(
    world.delivery,
    hearse,
    world.map,
    graves,
    dt,
    rng,
  );
  // A lost coffin goes back to the chapel.
  const delivered = climbed.coffinLost
    ? {
        ...stepped,
        state: { ...stepped.state, coffin: "atChapel" as const, dwell: 0 },
      }
    : stepped;
  const deliveredNow = delivered.state.deliveries - world.delivery.deliveries;
  const popped =
    world.popped + hits.events.length + flame.events.length + climbed.thrown;
  const penalty = climbed.coffinLost ? CONFIG.climb.coffinPenalty : 0;
  const score = Math.max(
    0,
    world.score +
      hits.scoreAdded +
      flame.events.length * CONFIG.score.pop +
      climbed.thrown * CONFIG.score.pop +
      deliveredNow * CONFIG.delivery.points -
      penalty,
  );
  // The delivery may have changed: the keep-out zones use the new state.
  const horde = fillToMinimum(
    { map: world.map, graves, delivery: delivered.state, nextId },
    hearse,
    zombies,
    wave,
    rng,
  );
  zombies = horde.zombies;
  nextId = horde.nextId;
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
    climb: climbed.state,
    powerUps: boxes.state,
    round: clock.round,
    zombies,
    time,
    spawnTimer,
    nextId,
    popped,
    score,
    events: [
      ...(wave > waveAt(world.time)
        ? [{ type: "waveStarted" as const, wave }]
        : []),
      ...resolved.events,
      ...hits.events,
      ...flame.events,
      ...boxes.events,
      ...climbed.events,
      ...delivered.events,
      ...clock.events,
    ],
  };
}
