import { CONFIG } from "../config";
import type { HearseState } from "./hearse";
import type { Zombie } from "./zombies";

/**
 * Zombies climb into a slow hearse (PRD D21, section 3). A walking zombie that stays near a slow
 * hearse climbs in and leaves the zombie list: the inside counter goes up. Each zombie inside
 * lowers the top speed. At `CONFIG.climb.loseCoffinAt` inside the coffin is lost and all zombies
 * jump out. Speed or a hard hit throws one zombie out: it pops.
 */

/** The time that one zombie has stayed near the slow hearse. */
export interface NearTime {
  id: number;
  seconds: number;
}

export interface ClimbState {
  /** Zombies in the hearse. */
  inside: number;
  /** Zombies that are near the slow hearse now, with their times. */
  near: readonly NearTime[];
  /** Seconds that the hearse has been at `shakeSpeed` or more in a row. */
  fastSeconds: number;
}

export interface ZombieClimbedInEvent {
  type: "zombieClimbedIn";
  id: number;
  x: number;
  z: number;
}

export interface CoffinLostEvent {
  type: "coffinLost";
}

/** A zombie flew out of the rear door: from (x, z) to (toX, toZ). It pops there. */
export interface ZombieThrownOutEvent {
  type: "zombieThrownOut";
  x: number;
  z: number;
  toX: number;
  toZ: number;
}

export type ClimbEvent =
  ZombieClimbedInEvent | CoffinLostEvent | ZombieThrownOutEvent;

export interface ClimbStep {
  hearse: HearseState;
  /** The zombies after the hit test of this step. */
  zombies: readonly Zombie[];
  /** The impacts (m/s) of the wall and tree hits of this step. */
  impacts: readonly number[];
  /** The id of the next new zombie. */
  nextId: number;
  /** Walking speed of a zombie that jumps out. */
  zombieSpeed: number;
  /** True when a zombie cannot stand at this place. */
  isBlocked: (x: number, z: number) => boolean;
}

export interface ClimbResult {
  state: ClimbState;
  zombies: Zombie[];
  nextId: number;
  events: ClimbEvent[];
  /** The coffin was lost in this step. */
  coffinLost: boolean;
  /** Zombies thrown out in this step: each one pops (+1). */
  thrown: number;
}

export function createClimb(): ClimbState {
  return { inside: 0, near: [], fastSeconds: 0 };
}

/** The share of the top speed that is left with `inside` zombies in the hearse. */
export function topSpeedFactor(inside: number): number {
  return Math.max(0, 1 - CONFIG.climb.topSpeedLossEach * inside);
}

/** The rear door in the world: on the heading axis, behind the middle. */
export function rearDoor(hearse: HearseState): { x: number; z: number } {
  return {
    x: hearse.x - Math.sin(hearse.heading) * CONFIG.climb.rearDoor,
    z: hearse.z - Math.cos(hearse.heading) * CONFIG.climb.rearDoor,
  };
}

/** Distance from a point to the middle line of the hearse body (between the two circle centres). */
function distanceToHearse(hearse: HearseState, x: number, z: number): number {
  const dx = x - hearse.x;
  const dz = z - hearse.z;
  const sin = Math.sin(hearse.heading);
  const cos = Math.cos(hearse.heading);
  const along = dx * sin + dz * cos;
  const across = dz * sin - dx * cos;
  const offset = CONFIG.collision.colliderOffset;
  return Math.hypot(across, along - Math.min(offset, Math.max(-offset, along)));
}

/** New walking zombies around the hearse, the first ones behind it. They face the hearse. */
function jumpOut(step: ClimbStep, count: number): Zombie[] {
  const { hearse } = step;
  const spread = 0.7;
  const rear = hearse.heading + Math.PI;
  const result: Zombie[] = [];
  for (let i = 0; i < count; i += 1) {
    const base = rear + (i - (count - 1) / 2) * spread;
    let place = { x: 0, z: 0 };
    // Turn around the hearse until the place is free. If none is, the first one stays.
    for (let turn = 0; turn < 12; turn += 1) {
      const angle = base + (turn * Math.PI) / 6;
      const x = hearse.x + Math.sin(angle) * CONFIG.climb.jumpOutRadius;
      const z = hearse.z + Math.cos(angle) * CONFIG.climb.jumpOutRadius;
      if (turn === 0) {
        place = { x, z };
      }
      if (!step.isBlocked(x, z)) {
        place = { x, z };
        break;
      }
    }
    result.push({
      id: step.nextId + i,
      x: place.x,
      z: place.z,
      heading: Math.atan2(hearse.x - place.x, hearse.z - place.z),
      speed: step.zombieSpeed,
      state: "walking",
      side: 0,
      goalX: place.x,
      goalZ: place.z,
      goalLeft: 0,
    });
  }
  return result;
}

/** One logic step of the zombies inside. */
export function stepClimb(
  state: ClimbState,
  step: ClimbStep,
  dt: number,
): ClimbResult {
  const config = CONFIG.climb;
  const { hearse } = step;
  const slow = hearse.speed < config.maxSpeed;
  const events: ClimbEvent[] = [];
  const kept: Zombie[] = [];
  const near: NearTime[] = [];
  let inside = state.inside;
  let lost = false;
  for (const zombie of step.zombies) {
    if (
      lost ||
      zombie.state !== "walking" ||
      !slow ||
      distanceToHearse(hearse, zombie.x, zombie.z) > config.radius
    ) {
      kept.push(zombie);
      continue;
    }
    const before = state.near.find((item) => item.id === zombie.id);
    const seconds = (before === undefined ? 0 : before.seconds) + dt;
    if (seconds < config.seconds) {
      near.push({ id: zombie.id, seconds });
      kept.push(zombie);
      continue;
    }
    inside += 1;
    events.push({
      type: "zombieClimbedIn",
      id: zombie.id,
      x: zombie.x,
      z: zombie.z,
    });
    lost = inside >= config.loseCoffinAt;
  }

  let zombies = kept;
  let nextId = step.nextId;
  let thrown = 0;
  let fastSeconds =
    hearse.speed >= config.shakeSpeed ? state.fastSeconds + dt : 0;
  if (lost) {
    // All zombies jump out at the hearse. They walk again.
    events.push({ type: "coffinLost" });
    zombies = [...kept, ...jumpOut(step, inside)];
    nextId += inside;
    inside = 0;
    fastSeconds = 0;
  } else {
    // Speed or a hard hit throws one zombie out for each cause.
    let throws = step.impacts.filter(
      (impact) => impact >= config.shakeImpact,
    ).length;
    if (fastSeconds >= config.shakeSeconds) {
      throws += 1;
      fastSeconds = 0;
    }
    thrown = Math.min(inside, throws);
    const door = rearDoor(hearse);
    for (let i = 0; i < thrown; i += 1) {
      events.push({
        type: "zombieThrownOut",
        x: door.x,
        z: door.z,
        toX: door.x - Math.sin(hearse.heading) * config.throwDistance,
        toZ: door.z - Math.cos(hearse.heading) * config.throwDistance,
      });
    }
    inside -= thrown;
  }
  return {
    state: { inside, near: lost ? [] : near, fastSeconds },
    zombies,
    nextId,
    events,
    coffinLost: lost,
    thrown,
  };
}
