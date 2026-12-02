import {
  Color,
  Group,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
  type BufferGeometry,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { CONFIG } from "../config";
import { rearDoor } from "../logic/climb";
import type { HearseState } from "../logic/hearse";
import { smoothstep } from "./geometry";
import { PALETTE } from "./palette";
import {
  armGeometry,
  headGeometry,
  HIP_Y,
  legGeometry,
  material,
  MODEL_HEIGHT,
  SHOULDER_Y,
  torsoGeometry,
} from "./zombies";

/**
 * The cartoon of the zombies inside (PRD D21): a zombie jumps onto the rear of a slow hearse and
 * slides in through the rear door (`CONFIG.climb.enterSeconds`). Zombies inside show 1 to 3 small
 * heads in the rear side windows, bobbing. A zombie that is thrown out flies out of the rear door
 * and pops into leaves and dust where it lands. No gore, no red.
 */

/** Height of the head origin in the window, in hearse metres: the sill of the side windows. */
const HEAD_Y = 1.14;
/** Side distance of the head middle from the hearse middle: half in the glass, half outside. */
const HEAD_X = 0.9;
/** Size of a head in the window against the head on a walking zombie. */
const HEAD_SCALE = 0.95;
/** The head z places in the hearse (front is +z): two in the rear door window, one in the long one. */
const HEAD_Z = [-0.82, -1.18, -2.02] as const;
/** Pool size of flying figures. */
const ACTORS = 8;
/** Height of the rear door sill on the hearse, in metres. */
const DOOR_Y = 0.95;

export interface Place {
  x: number;
  y: number;
  z: number;
}

/** A climbing zombie at time share `t` (0..1) of its jump: a hop to the rear door, then in. */
export function enterPlace(
  from: { x: number; z: number },
  door: { x: number; z: number },
  t: number,
): Place & { scale: number } {
  const k = Math.min(1, Math.max(0, t));
  const hop = 4 * CONFIG.climb.enterArc * k * (1 - k);
  return {
    x: from.x + (door.x - from.x) * k,
    z: from.z + (door.z - from.z) * k,
    y: hop + DOOR_Y * k * k,
    // It gets small as it slides through the door.
    scale: 1 - 0.8 * smoothstep(0.6, 1, k),
  };
}

/** A thrown zombie at time share `t` (0..1) of its flight: an arc from the door to the ground. */
export function flyPlace(
  from: { x: number; z: number },
  to: { x: number; z: number },
  t: number,
): Place {
  const k = Math.min(1, Math.max(0, t));
  return {
    x: from.x + (to.x - from.x) * k,
    z: from.z + (to.z - from.z) * k,
    y: DOOR_Y * (1 - k) + 4 * CONFIG.climb.flyArc * k * (1 - k),
  };
}

/** The place of head number `index` (0..2) in the side window, for the side -1 or 1. */
export function headPlace(index: number, side: -1 | 1): Place {
  return { x: side * HEAD_X, y: HEAD_Y, z: HEAD_Z[index] ?? HEAD_Z[0] };
}

/** The bob of a head in the window: a small lift and a small tilt. */
export function headBob(
  clock: number,
  index: number,
): { lift: number; tilt: number } {
  const angle = clock * 7 + index * 2.1;
  return { lift: 0.035 * Math.sin(angle), tilt: 0.12 * Math.sin(angle * 0.7) };
}

interface Flight {
  kind: "enter" | "fly";
  age: number;
  from: { x: number; z: number };
  to: { x: number; z: number };
  actor: Mesh;
}

export interface ClimbLayer {
  /** The flying figures. Add it to the scene. */
  group: Group;
  /** The heads in the windows. Add it to the hearse group. */
  heads: Group;
  /** A zombie at (x, z) climbs in: it jumps to the rear door. */
  climbIn: (x: number, z: number) => void;
  /** A zombie flies out of the rear door at (x, z) and lands at (toX, toZ). */
  throwOut: (x: number, z: number, toX: number, toZ: number) => void;
  /** Move the figures and the heads on. `inside` is the number of zombies in the hearse. */
  update: (hearse: HearseState, inside: number, frameSeconds: number) => void;
  /** Remove all figures (a new round). */
  reset: () => void;
}

/** A copy of a geometry with its vertex colours multiplied by a colour, and moved by a matrix. */
function placed(
  source: BufferGeometry,
  color: string | null,
  matrix: Matrix4,
): BufferGeometry {
  const geometry = source.clone();
  if (color !== null) {
    const tint = new Color(color);
    const colors = geometry.getAttribute("color");
    for (let i = 0; i < colors.count; i += 1) {
      colors.setXYZ(
        i,
        colors.getX(i) * tint.r,
        colors.getY(i) * tint.g,
        colors.getZ(i) * tint.b,
      );
    }
  }
  geometry.applyMatrix4(matrix);
  return geometry;
}

/**
 * One geometry of a small zombie with the arms forward, in one pose. The origin is on the ground, it
 * looks to +z. One mesh for the whole figure keeps the draw calls low.
 */
function actorGeometry(
  shapes: Record<"torso" | "head" | "arm" | "leg", BufferGeometry>,
): BufferGeometry {
  const scale = CONFIG.zombie.height / MODEL_HEIGHT;
  const matrix = new Matrix4();
  const part = (
    shape: BufferGeometry,
    color: string | null,
    x: number,
    y: number,
    z: number,
    tilt: number,
  ): BufferGeometry =>
    placed(
      shape,
      color,
      matrix.compose(
        new Vector3(x * scale, y * scale, z * scale),
        new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt),
        new Vector3(scale, scale, scale),
      ),
    );
  return mergeGeometries([
    part(shapes.torso, PALETTE.zombieShirtGrey, 0, HIP_Y, 0, 0.12),
    part(shapes.head, null, 0, SHOULDER_Y + 0.12, 0.02, 0.12),
    part(shapes.leg, null, 0.12, HIP_Y, 0, 0),
    part(shapes.leg, null, -0.12, HIP_Y, 0, 0),
    part(shapes.arm, null, 0.3, SHOULDER_Y, 0.02, -1.38),
    part(shapes.arm, null, -0.3, SHOULDER_Y, 0.02, -1.38),
  ]);
}

/**
 * `onLand` runs when a thrown zombie lands: the pop effect starts there.
 */
export function createClimbLayer(
  onLand: (x: number, z: number) => void,
): ClimbLayer {
  const group = new Group();
  group.name = "climb";
  const heads = new Group();
  heads.name = "zombies-inside";

  const geometry = {
    torso: torsoGeometry(),
    head: headGeometry(),
    arm: armGeometry(),
    leg: legGeometry(),
  };
  const figure = actorGeometry(geometry);
  const figureMaterial = material();
  const actors = Array.from({ length: ACTORS }, () => {
    const actor = new Mesh(figure, figureMaterial);
    actor.name = "climb-actor";
    actor.visible = false;
    group.add(actor);
    return actor;
  });
  const headMaterial = material();
  const flights: Flight[] = [];

  // Two heads for each slot: one in the window on each side of the hearse.
  const slots = HEAD_Z.map((_, index) =>
    ([-1, 1] as const).map((side) => {
      const mesh = new Mesh(geometry.head, headMaterial);
      mesh.name = "inside-head";
      const place = headPlace(index, side);
      mesh.position.set(place.x, place.y, place.z);
      mesh.scale.setScalar(HEAD_SCALE);
      // The face looks out of the window.
      mesh.rotation.y = (side * Math.PI) / 2;
      mesh.visible = false;
      heads.add(mesh);
      return mesh;
    }),
  );

  let clock = 0;
  const door = new Vector3();

  function start(
    kind: Flight["kind"],
    from: { x: number; z: number },
    to: { x: number; z: number },
  ): void {
    const actor = actors.find(
      (item) => !flights.some((flight) => flight.actor === item),
    );
    if (actor === undefined) {
      // No free figure: the effect is dropped. The game state is not changed.
      if (kind === "fly") {
        onLand(to.x, to.z);
      }
      return;
    }
    flights.push({ kind, age: 0, from, to, actor });
    actor.visible = true;
  }

  function update(
    hearse: HearseState,
    inside: number,
    frameSeconds: number,
  ): void {
    const dt = Math.min(Math.max(frameSeconds, 0), 0.1);
    clock += dt;
    const place = rearDoor(hearse);
    door.set(place.x, 0, place.z);
    for (let i = flights.length - 1; i >= 0; i -= 1) {
      const flight = flights[i];
      if (flight === undefined) {
        continue;
      }
      flight.age += dt;
      const seconds =
        flight.kind === "enter"
          ? CONFIG.climb.enterSeconds
          : CONFIG.climb.flySeconds;
      const t = flight.age / seconds;
      if (t >= 1) {
        flight.actor.visible = false;
        flights.splice(i, 1);
        if (flight.kind === "fly") {
          onLand(flight.to.x, flight.to.z);
        }
        continue;
      }
      const { actor } = flight;
      if (flight.kind === "enter") {
        const at = enterPlace(flight.from, door, t);
        actor.position.set(at.x, at.y, at.z);
        actor.scale.setScalar(at.scale);
        actor.rotation.set(
          0,
          Math.atan2(door.x - flight.from.x, door.z - flight.from.z),
          0,
        );
      } else {
        const at = flyPlace(flight.from, flight.to, t);
        actor.position.set(at.x, at.y, at.z);
        actor.scale.setScalar(1);
        // It tumbles one and a half turns, facing back along the way it flies.
        actor.rotation.set(
          -t * Math.PI * 3,
          Math.atan2(flight.to.x - flight.from.x, flight.to.z - flight.from.z),
          0,
        );
      }
    }

    // A figure that still slides in is not yet a head in the window.
    const sliding = flights.filter((flight) => flight.kind === "enter").length;
    const shown = Math.max(0, Math.min(inside - sliding, HEAD_Z.length));
    for (const [index, pair] of slots.entries()) {
      const bob = headBob(clock, index);
      for (const [sideIndex, mesh] of pair.entries()) {
        mesh.visible = index < shown;
        const place = headPlace(index, sideIndex === 0 ? -1 : 1);
        mesh.position.y = place.y + bob.lift;
        mesh.rotation.z = bob.tilt;
      }
    }
  }

  return {
    group,
    heads,
    climbIn: (x, z) => {
      start("enter", { x, z }, { x, z });
    },
    throwOut: (x, z, toX, toZ) => {
      start("fly", { x, z }, { x: toX, z: toZ });
    },
    update,
    reset: () => {
      flights.length = 0;
      for (const actor of actors) {
        actor.visible = false;
      }
    },
  };
}
