import { CONFIG } from "../config";
import { pushOutOfHearse, type Shape, type Vec } from "./collision";
import { pickupZone } from "./delivery";
import type { HearseState } from "./hearse";
import type { ZombieHitEvent } from "./hits";
import type { CemeteryMap } from "./map";
import type { Zombie } from "./zombies";

/**
 * Mystery power-up boxes (PRD D20, section 3). Boxes stand on the roads and the open grass. The
 * hearse takes a box by driving through it: that gives one power-up for a few seconds. A new box
 * while a power-up runs gives a new power-up and restarts the time. A taken box comes back at a
 * random free place after `CONFIG.powerUps.respawnSeconds`. Pure logic: the random function is
 * injected.
 */

export type PowerUpType = "boost" | "flame";

/** The order of this list and the random function decide which power-up a box gives. */
export const POWER_UP_TYPES: readonly PowerUpType[] = ["boost", "flame"];

export interface PowerBox {
  id: number;
  x: number;
  z: number;
  /** A test box that always gives this power-up. Missing means a random one. */
  fixed?: PowerUpType | undefined;
}

export interface ActivePowerUp {
  type: PowerUpType;
  secondsLeft: number;
}

export interface PowerUpState {
  /** The boxes that stand now. */
  boxes: readonly PowerBox[];
  /** Seconds left until each missing box comes back. */
  respawns: readonly number[];
  active: ActivePowerUp | null;
  nextId: number;
}

/** The hearse took a box. */
export interface BoxTakenEvent {
  type: "boxTaken";
  id: number;
  powerUp: PowerUpType;
}

export type PowerUpEvent = BoxTakenEvent;

const CFG = CONFIG.powerUps;

/** How long each power-up runs, in seconds. */
export function powerUpSeconds(type: PowerUpType): number {
  return type === "boost" ? CFG.boost.seconds : CFG.flame.seconds;
}

function distanceToShape(x: number, z: number, shape: Shape): number {
  if (shape.kind === "circle") {
    return Math.hypot(x - shape.x, z - shape.z) - shape.r;
  }
  const dx = Math.max(shape.minX - x, 0, x - shape.maxX);
  const dz = Math.max(shape.minZ - z, 0, z - shape.maxZ);
  return Math.hypot(dx, dz);
}

/** Tries for one random place before the box waits for the next step. */
const ATTEMPTS = 80;
/** Share of the places that are taken from the roads. */
const ROAD_SHARE = 0.6;

/** True when a box can stand at this place. */
function isFree(
  map: CemeteryMap,
  boxes: readonly PowerBox[],
  avoid: readonly Vec[],
  x: number,
  z: number,
): boolean {
  const clear = CFG.boxRadius + CFG.obstacleClearance;
  // The pickup zone stays free: a box there would give a power-up to a hearse that loads a coffin.
  const pickup = pickupZone(map);
  return (
    Math.hypot(x - pickup.x, z - pickup.z) >=
      CONFIG.delivery.pickupRadius + clear &&
    map.obstacles.every((shape) => distanceToShape(x, z, shape) >= clear) &&
    map.graves.every(
      (grave) =>
        Math.hypot(x - grave.x, z - grave.z) >=
        CONFIG.map.graves.radius + clear,
    ) &&
    boxes.every((box) => Math.hypot(x - box.x, z - box.z) >= CFG.boxSpacing) &&
    avoid.every(
      (spot) => Math.hypot(x - spot.x, z - spot.z) >= CFG.startClearance,
    )
  );
}

/** A random free place on a road or on open grass, or null when the tries find none. */
function freePlace(
  map: CemeteryMap,
  boxes: readonly PowerBox[],
  avoid: readonly Vec[],
  rng: () => number,
): Vec | null {
  const edge = CFG.boxRadius + CFG.obstacleClearance;
  const { bounds } = map;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const road =
      map.roads.length > 0 && rng() < ROAD_SHARE
        ? map.roads[Math.floor(rng() * map.roads.length)]
        : undefined;
    const area = road ?? {
      minX: bounds.minX,
      maxX: bounds.maxX,
      minZ: bounds.minZ,
      maxZ: bounds.maxZ,
    };
    const x = area.minX + edge + rng() * (area.maxX - area.minX - 2 * edge);
    const z = area.minZ + edge + rng() * (area.maxZ - area.minZ - 2 * edge);
    if (
      x > bounds.minX + edge &&
      x < bounds.maxX - edge &&
      z > bounds.minZ + edge &&
      z < bounds.maxZ - edge &&
      isFree(map, boxes, avoid, x, z)
    ) {
      return { x, z };
    }
  }
  return null;
}

/** The boxes at the start of a round: `boxCount` boxes, away from the hearse start. */
export function createPowerUps(
  map: CemeteryMap,
  rng: () => number,
): PowerUpState {
  const boxes: PowerBox[] = [];
  for (let i = 0; i < CFG.boxCount; i += 1) {
    const place = freePlace(map, boxes, [map.hearseStart], rng);
    if (place !== null) {
      boxes.push({ id: i + 1, x: place.x, z: place.z });
    }
  }
  return { boxes, respawns: [], active: null, nextId: CFG.boxCount + 1 };
}

/** The state with one more box. A `fixed` box always gives that power-up (test hook). */
export function placeBox(
  state: PowerUpState,
  x: number,
  z: number,
  fixed?: PowerUpType,
): PowerUpState {
  return {
    ...state,
    boxes: [...state.boxes, { id: state.nextId, x, z, fixed }],
    nextId: state.nextId + 1,
  };
}

export interface PowerUpStep {
  state: PowerUpState;
  events: BoxTakenEvent[];
}

/**
 * One logic step: the time of the active power-up runs down, boxes come back, and the hearse
 * takes the boxes that it touches.
 */
export function stepPowerUps(
  state: PowerUpState,
  hearse: Pick<HearseState, "x" | "z" | "heading">,
  map: CemeteryMap,
  dt: number,
  rng: () => number,
): PowerUpStep {
  let active: ActivePowerUp | null =
    state.active !== null && state.active.secondsLeft - dt > 0
      ? { ...state.active, secondsLeft: state.active.secondsLeft - dt }
      : null;

  // Boxes that come back. No more than `boxCount` stand at once.
  const boxes: PowerBox[] = [...state.boxes];
  const respawns: number[] = [];
  let nextId = state.nextId;
  for (const left of state.respawns) {
    if (left - dt > 0) {
      respawns.push(left - dt);
    } else if (boxes.length < CFG.boxCount) {
      const place = freePlace(map, boxes, [map.hearseStart, hearse], rng);
      if (place === null) {
        // No free place now: try again at the next step.
        respawns.push(0);
      } else {
        boxes.push({ id: nextId, x: place.x, z: place.z });
        nextId += 1;
      }
    }
  }

  // Boxes that the hearse touches.
  const events: BoxTakenEvent[] = [];
  const standing: PowerBox[] = [];
  for (const box of boxes) {
    if (
      pushOutOfHearse({ x: box.x, z: box.z, r: CFG.boxRadius }, hearse) === null
    ) {
      standing.push(box);
      continue;
    }
    const type =
      box.fixed ??
      POWER_UP_TYPES[Math.floor(rng() * POWER_UP_TYPES.length)] ??
      "boost";
    active = { type, secondsLeft: powerUpSeconds(type) };
    events.push({ type: "boxTaken", id: box.id, powerUp: type });
    respawns.push(CFG.respawnSeconds);
  }
  return {
    state: { boxes: standing, respawns, active, nextId },
    events,
  };
}

/** The factors for the hearse motion. */
export interface HearseTuning {
  /** Factor of the top speed. */
  speed: number;
  /** Factor of the turn rate. */
  turn: number;
  /** Drift grip (0..1), or undefined for no drift. */
  drift: number | undefined;
}

/** The hearse motion factors for the active power-up: only a boost changes them. */
export function hearseTuning(active: ActivePowerUp | null): HearseTuning {
  if (active?.type !== "boost") {
    return { speed: 1, turn: 1, drift: undefined };
  }
  return {
    speed: CFG.boost.topSpeedFactor,
    turn: CFG.boost.turnFactor,
    drift: CFG.boost.driftGrip,
  };
}

/** True when the place is in the flame cone in front of the hearse. */
export function inFlameCone(
  hearse: Pick<HearseState, "x" | "z" | "heading">,
  x: number,
  z: number,
): boolean {
  const { range, halfAngleDeg, muzzle } = CFG.flame;
  const fx = Math.sin(hearse.heading);
  const fz = Math.cos(hearse.heading);
  const dx = x - (hearse.x + fx * muzzle);
  const dz = z - (hearse.z + fz * muzzle);
  const ahead = dx * fx + dz * fz;
  if (ahead < 0 || ahead > range) {
    return false;
  }
  const side = Math.abs(dx * fz - dz * fx);
  return side <= ahead * Math.tan((halfAngleDeg * Math.PI) / 180);
}

export interface FlameResult {
  zombies: readonly Zombie[];
  events: ZombieHitEvent[];
}

/**
 * Every walking zombie in the flame cone pops (one `zombieHit` event with `cause: "flame"` each).
 * The same list comes back when nothing pops.
 */
export function flamePops(
  active: ActivePowerUp | null,
  hearse: Pick<HearseState, "x" | "z" | "heading">,
  zombies: readonly Zombie[],
): FlameResult {
  if (active?.type !== "flame") {
    return { zombies, events: [] };
  }
  const events: ZombieHitEvent[] = [];
  const next = zombies.map((zombie): Zombie => {
    if (
      zombie.state !== "walking" ||
      !inFlameCone(hearse, zombie.x, zombie.z)
    ) {
      return zombie;
    }
    events.push({
      type: "zombieHit",
      id: zombie.id,
      x: zombie.x,
      z: zombie.z,
      cause: "flame",
    });
    return { ...zombie, state: "popped" };
  });
  return events.length > 0 ? { zombies: next, events } : { zombies, events };
}
