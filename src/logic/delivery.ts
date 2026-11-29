import { CONFIG } from "../config";
import type { Grave } from "./graves";
import type { HearseState } from "./hearse";
import type { Vec } from "./collision";
import type { CemeteryMap } from "./map";
import { chapelDoor } from "./zombies";

/**
 * The coffin delivery loop (PRD D21, section 3). The coffin waits at the chapel. The hearse loads
 * it in the pickup zone, drives it to the one target grave, and delivers it there. Both need a
 * slow hearse that stays in the zone for some time. Then a new coffin waits and a new grave is dug.
 */

export interface DeliveryState {
  coffin: "atChapel" | "inHearse";
  /** The dug grave. Null only when no grave fits (all broken). */
  targetGraveId: number | null;
  /** Seconds that the hearse has stayed slowly in the zone of the current goal. */
  dwell: number;
  deliveries: number;
}

export interface CoffinLoadedEvent {
  type: "coffinLoaded";
}

export interface CoffinDeliveredEvent {
  type: "coffinDelivered";
  graveId: number;
}

export type DeliveryEvent = CoffinLoadedEvent | CoffinDeliveredEvent;

/** The centre of the pickup zone: in front of the chapel door. */
export function pickupZone(map: CemeteryMap): Vec {
  const door = chapelDoor(map);
  return { x: door.x, z: door.z + CONFIG.delivery.pickupFromDoor };
}

/**
 * The next target: a standing grave at least `minChapelDistance` from the chapel door. It is
 * never `previous` (the last target) and never a broken grave. Null when no grave fits.
 */
export function pickTarget(
  map: CemeteryMap,
  graves: readonly Grave[],
  previous: number | null,
  rng: () => number,
): number | null {
  const door = chapelDoor(map);
  const fits = graves.filter(
    (grave) =>
      grave.state === "standing" &&
      grave.id !== previous &&
      Math.hypot(grave.x - door.x, grave.z - door.z) >=
        CONFIG.delivery.minChapelDistance,
  );
  const pick = fits[Math.floor(rng() * fits.length)];
  return pick === undefined ? null : pick.id;
}

export function createDelivery(
  map: CemeteryMap,
  graves: readonly Grave[],
  rng: () => number,
): DeliveryState {
  return {
    coffin: "atChapel",
    targetGraveId: pickTarget(map, graves, null, rng),
    dwell: 0,
    deliveries: 0,
  };
}

/** How full the zone ring is, 0..1: the dwell time against the time that the goal needs. */
export function dwellShare(state: DeliveryState): number {
  if (state.targetGraveId === null && state.coffin === "inHearse") {
    return 0;
  }
  const needed =
    state.coffin === "atChapel"
      ? CONFIG.delivery.pickupSeconds
      : CONFIG.delivery.deliverSeconds;
  return Math.min(1, state.dwell / needed);
}

/**
 * One logic step. The goal is the pickup zone (coffin at the chapel) or the zone of the target
 * grave (coffin in the hearse). The hearse centre must be in the zone and slower than `maxSpeed`.
 * Leaving the zone or driving too fast resets the dwell time.
 */
export function stepDelivery(
  state: DeliveryState,
  hearse: HearseState,
  map: CemeteryMap,
  graves: readonly Grave[],
  dt: number,
  rng: () => number,
): { state: DeliveryState; events: DeliveryEvent[] } {
  const config = CONFIG.delivery;
  const loading = state.coffin === "atChapel";
  const target = graves.find((grave) => grave.id === state.targetGraveId);
  if (!loading && target === undefined) {
    // No grave to go to: nothing to deliver.
    return { state, events: [] };
  }
  const centre = target === undefined || loading ? pickupZone(map) : target;
  const radius = loading ? config.pickupRadius : config.graveRadius;
  const inside =
    Math.hypot(hearse.x - centre.x, hearse.z - centre.z) <= radius &&
    hearse.speed < config.maxSpeed;
  if (!inside) {
    return state.dwell === 0
      ? { state, events: [] }
      : { state: { ...state, dwell: 0 }, events: [] };
  }
  const dwell = state.dwell + dt;
  if (loading) {
    if (dwell < config.pickupSeconds) {
      return { state: { ...state, dwell }, events: [] };
    }
    return {
      state: { ...state, coffin: "inHearse", dwell: 0 },
      events: [{ type: "coffinLoaded" }],
    };
  }
  if (dwell < config.deliverSeconds) {
    return { state: { ...state, dwell }, events: [] };
  }
  return {
    state: {
      coffin: "atChapel",
      targetGraveId: pickTarget(map, graves, state.targetGraveId, rng),
      dwell: 0,
      deliveries: state.deliveries + 1,
    },
    events: [
      {
        type: "coffinDelivered",
        graveId: target === undefined ? -1 : target.id,
      },
    ],
  };
}
