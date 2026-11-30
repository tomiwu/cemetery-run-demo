import {
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  ConeGeometry,
  ExtrudeGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  RingGeometry,
  Shape,
} from "three";
import { CONFIG } from "../config";
import { dwellShare, pickupZone, type DeliveryState } from "../logic/delivery";
import type { CemeteryMap } from "../logic/map";
import { chapelDoor } from "../logic/zombies";
import { GeometryBatch } from "./geometry";
import { patches } from "./glow";
import { PALETTE } from "./palette";

/**
 * The coffin delivery look (PRD D21): the coffin on a trestle at the chapel door with a warm light
 * and a pickup ring, and the dug target grave (open pit, earth mound, shovel, a bobbing arrow and
 * a zone ring that fills while the hearse stays). On a delivery the coffin lowers into the pit,
 * earth fills it, and the grave becomes a normal grave with a fresh candle.
 * Everything is made in code, low-poly, in a few draw calls. Nothing is created during play.
 */

/** Coffin length in metres. The model is about 2 m long, 0.76 m wide and 0.4 m high. */
const COFFIN_HEIGHT = 0.4;
/** Height of the coffin on the trestle. */
const TRESTLE_HEIGHT = 0.52;
/** The trestle stands beside the door, so that the hearse in the pickup zone does not hide it. */
const TRESTLE_FROM_DOOR = 1.3;
const TRESTLE_SIDE = 2.4;
/** The pit centre in the frame of a grave (local x, z). The plot of a grave starts at z = 0.3. */
const PIT_X = 0;
const PIT_Z = 1.02;
const PIT_WIDTH = 0.8;
const PIT_LENGTH = 1.5;
/** Coffin scale in the pit, so that it fits in. */
const PIT_COFFIN_SCALE = 0.85;
/** Lowest coffin height (the top is under the ground). */
const COFFIN_SUNK_Y = -0.55;
const COFFIN_HOVER_Y = 0.9;
const RING_HEIGHT = 0.05;
const ARROW_SCALE = 1.35;
/** The low mound of a finished grave. */
const MOUND_SCALE = new Matrix4().makeScale(0.75, 0.3, 1.4);

/** The two phases of the delivery effect, 0..1 each, and whether it is over. */
export interface CloseProgress {
  lower: number;
  fill: number;
  done: boolean;
}

/** Progress of the delivery effect `elapsed` seconds after the delivery. */
export function closeProgress(elapsed: number): CloseProgress {
  const { lowerSeconds, fillSeconds } = CONFIG.delivery;
  const share = (value: number): number => Math.min(1, Math.max(0, value));
  return {
    lower: share(elapsed / lowerSeconds),
    fill: share((elapsed - lowerSeconds) / fillSeconds),
    done: elapsed >= lowerSeconds + fillSeconds,
  };
}

/** The height of the arrow above its rest height: a slow bob. */
export function arrowBob(clock: number): number {
  return (
    Math.sin(clock * CONFIG.delivery.arrow.bobSpeed) * CONFIG.delivery.arrow.bob
  );
}

/** Half width of the coffin outline at `x` (the length axis, -1 head .. 1 foot). */
function coffinHalfWidth(x: number): number {
  return x < -0.5 ? 0.2 + (x + 1) * 0.36 : 0.38 - ((x + 0.5) / 1.5) * 0.14;
}

/** A low-poly coffin (six sided outline): dark wood, a lighter lid inlay and brass handles. */
export function coffinGeometry(): BufferGeometry {
  const outline = new Shape();
  outline.moveTo(-1, -0.2);
  outline.lineTo(-0.5, -0.38);
  outline.lineTo(1, -0.24);
  outline.lineTo(1, 0.24);
  outline.lineTo(-0.5, 0.38);
  outline.lineTo(-1, 0.2);
  outline.closePath();
  const body = new ExtrudeGeometry(outline, {
    depth: COFFIN_HEIGHT,
    bevelEnabled: false,
  });
  // The outline lies in x/y and the depth goes along z: turn it so that the depth is up.
  body.rotateX(-Math.PI / 2);
  const batch = new GeometryBatch();
  batch.add(body, { color: PALETTE.coffinWood });
  // A lighter lid inlay.
  batch.add(new BoxGeometry(1.5, 0.03, 0.28), {
    x: 0.1,
    y: COFFIN_HEIGHT + 0.012,
    color: PALETTE.coffinWoodLight,
  });
  // Brass handles, three on each side, and a brass strip at the head.
  for (const side of [-1, 1]) {
    for (const x of [-0.4, 0.25, 0.8]) {
      batch.add(new BoxGeometry(0.22, 0.05, 0.05), {
        x,
        y: 0.22,
        z: side * (coffinHalfWidth(x) + 0.02),
        color: PALETTE.brass,
      });
    }
  }
  batch.add(new BoxGeometry(0.04, 0.05, 0.2), {
    x: -1.01,
    y: 0.22,
    color: PALETTE.brass,
  });
  return batch.build();
}

function trestleGeometry(): BufferGeometry {
  const batch = new GeometryBatch();
  for (const x of [-0.65, 0.65]) {
    batch.add(new BoxGeometry(0.1, 0.07, 0.85), {
      x,
      y: TRESTLE_HEIGHT - 0.035,
      color: PALETTE.coffinWoodLight,
    });
    for (const z of [-0.38, 0.38]) {
      // The legs lean outwards a little.
      batch.add(new BoxGeometry(0.08, TRESTLE_HEIGHT, 0.08), {
        x,
        y: TRESTLE_HEIGHT / 2,
        z,
        tilt: z > 0 ? -0.12 : 0.12,
        color: PALETTE.coffinWood,
      });
    }
  }
  return batch.build();
}

function litMaterial(): MeshStandardMaterial {
  return new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    flatShading: true,
  });
}

/** A flat ring on the ground with a disc that grows from the middle to the ring. */
function zoneRing(radius: number): {
  group: Group;
  setFill: (share: number) => void;
  setStrength: (opacity: number) => void;
} {
  const ringGeometry = new RingGeometry(radius - 0.18, radius, 48);
  ringGeometry.rotateX(-Math.PI / 2);
  const discGeometry = new CircleGeometry(radius, 48);
  discGeometry.rotateX(-Math.PI / 2);
  const ringMaterial = new MeshBasicMaterial({
    color: PALETTE.accent,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    fog: false,
  });
  const fillMaterial = new MeshBasicMaterial({
    color: PALETTE.accent,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    fog: false,
  });
  const ring = new Mesh(ringGeometry, ringMaterial);
  const disc = new Mesh(discGeometry, fillMaterial);
  ring.position.y = RING_HEIGHT;
  disc.position.y = RING_HEIGHT - 0.01;
  ring.renderOrder = 3;
  disc.renderOrder = 3;
  disc.visible = false;
  const group = new Group();
  group.add(disc, ring);
  return {
    group,
    setFill: (share) => {
      disc.visible = share > 0;
      disc.scale.set(Math.max(share, 1e-3), 1, Math.max(share, 1e-3));
    },
    setStrength: (opacity) => {
      ringMaterial.opacity = opacity;
      fillMaterial.opacity = opacity * 0.55;
    },
  };
}

/** The open pit, earth, shovel and arrow of one dug grave, in the frame of the grave. */
function buildSite(): {
  group: Group;
  frame: Group;
  cover: Mesh;
  coffin: Mesh;
  arrow: Group;
  ring: ReturnType<typeof zoneRing>;
} {
  const batch = new GeometryBatch();
  // The dark pit with a rim of earth lumps.
  batch.add(new BoxGeometry(PIT_WIDTH, 0.12, PIT_LENGTH), {
    x: PIT_X,
    y: 0.04,
    z: PIT_Z,
    color: PALETTE.pit,
  });
  for (const side of [-1, 1]) {
    batch.add(new BoxGeometry(0.16, 0.1, PIT_LENGTH + 0.3), {
      x: PIT_X + side * (PIT_WIDTH / 2 + 0.06),
      y: 0.08,
      z: PIT_Z,
      color: PALETTE.freshEarth,
    });
    batch.add(new BoxGeometry(PIT_WIDTH + 0.3, 0.1, 0.16), {
      x: PIT_X,
      y: 0.08,
      z: PIT_Z + side * (PIT_LENGTH / 2 + 0.06),
      color: PALETTE.freshEarth,
    });
  }
  // The earth mound beside the pit, and a shovel stuck in it.
  batch.add(new IcosahedronGeometry(0.62, 0), {
    x: 1.05,
    y: 0.14,
    z: PIT_Z - 0.1,
    scale: [1, 0.55, 1.5],
    turn: 0.5,
    color: PALETTE.freshEarth,
  });
  batch.add(new IcosahedronGeometry(0.34, 0), {
    x: 1.35,
    y: 0.08,
    z: PIT_Z + 0.8,
    scale: [1, 0.5, 1.2],
    turn: 1.1,
    color: PALETTE.mapEarth,
  });
  const shovelX = 0.95;
  const shovelZ = PIT_Z - 0.05;
  // The shovel leans a little (lean turns around the z axis).
  batch.add(new BoxGeometry(0.05, 1.25, 0.05), {
    x: shovelX,
    y: 0.78,
    z: shovelZ,
    lean: 0.18,
    color: PALETTE.shovelWood,
  });
  batch.add(new BoxGeometry(0.3, 0.05, 0.05), {
    x: shovelX - 0.12,
    y: 1.4,
    z: shovelZ,
    lean: 0.18,
    color: PALETTE.shovelWood,
  });
  batch.add(new BoxGeometry(0.24, 0.32, 0.04), {
    x: shovelX + 0.03,
    y: 0.3,
    z: shovelZ,
    lean: 0.18,
    color: PALETTE.shovelSteel,
  });
  const statics = new Mesh(batch.build(), litMaterial());
  statics.name = "dug-grave";

  const cover = new Mesh(
    new BoxGeometry(PIT_WIDTH, 0.16, PIT_LENGTH),
    new MeshStandardMaterial({
      color: PALETTE.freshEarth,
      roughness: 1,
      flatShading: true,
    }),
  );
  cover.position.set(PIT_X, COFFIN_SUNK_Y, PIT_Z);
  cover.visible = false;

  const coffin = new Mesh(coffinGeometry(), litMaterial());
  coffin.name = "coffin-lowered";
  // The coffin lies along the grave (the local z axis).
  coffin.rotation.y = Math.PI / 2;
  coffin.scale.setScalar(PIT_COFFIN_SCALE);
  coffin.position.set(PIT_X, COFFIN_HOVER_Y, PIT_Z);
  coffin.visible = false;

  // The arrow: a cone that points down on a short shaft, in the accent colour.
  const arrow = new Group();
  const arrowMaterial = new MeshBasicMaterial({
    color: PALETTE.accent,
    fog: false,
  });
  const head = new Mesh(new ConeGeometry(0.5, 0.9, 4), arrowMaterial);
  head.rotation.x = Math.PI;
  head.position.y = 0.45;
  const shaft = new Mesh(new BoxGeometry(0.3, 0.7, 0.3), arrowMaterial);
  shaft.position.y = 1.25;
  arrow.add(head, shaft);
  arrow.scale.setScalar(ARROW_SCALE);

  const ring = zoneRing(CONFIG.delivery.graveRadius);

  const frame = new Group();
  frame.add(statics, cover, coffin);
  const group = new Group();
  group.add(frame, arrow, ring.group);
  group.visible = false;
  return { group, frame, cover, coffin, arrow, ring };
}

export interface DeliveryLayer {
  group: Group;
  /** Show the state: coffin, rings, dug grave, arrow. Call it each frame. */
  update: (state: DeliveryState, frameSeconds: number) => void;
  /** A delivery happened at this grave: start the lowering effect. */
  delivered: (graveId: number) => void;
  /** A new round: no finished grave, no effect. */
  reset: () => void;
}

export function createDeliveryLayer(map: CemeteryMap): DeliveryLayer {
  const group = new Group();
  group.name = "delivery";
  const door = chapelDoor(map);
  const zone = pickupZone(map);

  // The coffin on the trestle at the chapel door, with a warm light.
  const chapelGroup = new Group();
  const trestle = new Mesh(trestleGeometry(), litMaterial());
  const waiting = new Mesh(coffinGeometry(), litMaterial());
  waiting.name = "coffin";
  waiting.position.y = TRESTLE_HEIGHT;
  chapelGroup.add(trestle, waiting);
  chapelGroup.position.set(
    door.x + TRESTLE_SIDE,
    0,
    door.z + TRESTLE_FROM_DOOR,
  );
  const light = new PointLight(PALETTE.candle, 9, 11, 1.4);
  light.position.set(
    door.x + TRESTLE_SIDE,
    1.7,
    door.z + TRESTLE_FROM_DOOR + 0.6,
  );
  const pool = patches(
    [
      {
        x: door.x + TRESTLE_SIDE,
        y: 0.045,
        z: door.z + TRESTLE_FROM_DOOR,
        size: 5,
      },
    ],
    { color: PALETTE.candle, opacity: 0.5, additive: true, power: 1.6 },
  );
  const pickupRing = zoneRing(CONFIG.delivery.pickupRadius);
  pickupRing.group.position.set(zone.x, 0, zone.z);
  group.add(chapelGroup, light, pool, pickupRing.group);

  const active = buildSite();
  const closing = buildSite();
  closing.arrow.visible = false;
  closing.ring.group.visible = false;
  group.add(active.group, closing.group);

  // Finished graves: a low earth mound and a fresh candle for each grave, hidden until needed.
  const graves = map.graves;
  const count = Math.max(1, graves.length);
  const moundMesh = new InstancedMesh(
    new IcosahedronGeometry(0.5, 0),
    new MeshStandardMaterial({
      color: PALETTE.freshEarth,
      roughness: 1,
      flatShading: true,
    }),
    count,
  );
  const candleMesh = new InstancedMesh(
    new BoxGeometry(0.16, 0.24, 0.16),
    new MeshBasicMaterial({ color: PALETTE.flame, fog: false }),
    count,
  );
  const candleGlow = patches(
    graves.map((grave) => ({ x: grave.x, y: 0.05, z: grave.z, size: 0 })),
    { color: PALETTE.candle, opacity: 0.55, additive: true, power: 1.5 },
  );
  moundMesh.frustumCulled = false;
  candleMesh.frustumCulled = false;
  group.add(moundMesh, candleMesh, candleGlow);
  const matrix = new Matrix4();
  const hidden = new Matrix4().makeScale(0, 0, 0);

  function hideFinished(id: number): void {
    moundMesh.setMatrixAt(id, hidden);
    candleMesh.setMatrixAt(id, hidden);
    matrix.makeScale(0, 0, 0);
    candleGlow.setMatrixAt(id, matrix);
    moundMesh.instanceMatrix.needsUpdate = true;
    candleMesh.instanceMatrix.needsUpdate = true;
    candleGlow.instanceMatrix.needsUpdate = true;
  }

  function showFinished(id: number): void {
    const grave = graves[id];
    if (grave === undefined) {
      return;
    }
    const cos = Math.cos(grave.turn);
    const sin = Math.sin(grave.turn);
    const at = (lx: number, lz: number): { x: number; z: number } => ({
      x: grave.x + lx * cos + lz * sin,
      z: grave.z - lx * sin + lz * cos,
    });
    const pit = at(PIT_X, PIT_Z);
    matrix.makeRotationY(grave.turn).multiply(MOUND_SCALE);
    matrix.setPosition(pit.x, 0.06, pit.z);
    moundMesh.setMatrixAt(id, matrix);
    // The fresh candle stands at the foot of the grave.
    const foot = at(0, 1.95);
    matrix.makeRotationY(grave.turn);
    matrix.setPosition(foot.x, 0.12, foot.z);
    candleMesh.setMatrixAt(id, matrix);
    matrix.makeScale(1.7, 1, 1.7);
    matrix.setPosition(foot.x, 0.05, foot.z);
    candleGlow.setMatrixAt(id, matrix);
    moundMesh.instanceMatrix.needsUpdate = true;
    candleMesh.instanceMatrix.needsUpdate = true;
    candleGlow.instanceMatrix.needsUpdate = true;
  }

  function resetAll(): void {
    for (let id = 0; id < graves.length; id += 1) {
      hideFinished(id);
    }
  }
  resetAll();

  function placeSite(site: ReturnType<typeof buildSite>, id: number): void {
    const grave = graves[id];
    if (grave === undefined) {
      site.group.visible = false;
      return;
    }
    site.group.visible = true;
    site.frame.position.set(grave.x, 0, grave.z);
    site.frame.rotation.y = grave.turn;
    site.arrow.position.set(grave.x, CONFIG.delivery.arrow.height, grave.z);
    site.ring.group.position.set(grave.x, 0, grave.z);
  }

  let clock = 0;
  let shownTarget: number | null = null;
  /** The grave of the running delivery effect and the seconds since it started. */
  let closingId: number | null = null;
  let closingTime = 0;

  function finishClosing(): void {
    if (closingId !== null) {
      showFinished(closingId);
    }
    closingId = null;
    closing.group.visible = false;
  }

  function delivered(graveId: number): void {
    finishClosing();
    closingId = graveId;
    closingTime = 0;
    placeSite(closing, graveId);
    closing.arrow.visible = false;
    closing.ring.group.visible = false;
    closing.coffin.visible = true;
    closing.cover.visible = true;
    closing.cover.position.y = COFFIN_SUNK_Y;
    closing.coffin.position.y = COFFIN_HOVER_Y;
  }

  function update(state: DeliveryState, frameSeconds: number): void {
    clock += frameSeconds;
    const loading = state.coffin === "atChapel";
    waiting.visible = loading;
    pickupRing.group.visible = loading;
    pickupRing.setFill(loading ? dwellShare(state) : 0);
    pickupRing.setStrength(0.6);

    // The dug grave that the player drives to.
    if (state.targetGraveId !== shownTarget) {
      shownTarget = state.targetGraveId;
      if (shownTarget === null) {
        active.group.visible = false;
      } else {
        // A grave that got a coffin before is dug open again.
        hideFinished(shownTarget);
        placeSite(active, shownTarget);
      }
    }
    active.arrow.position.y = CONFIG.delivery.arrow.height + arrowBob(clock);
    active.arrow.rotation.y = clock * 0.9;
    active.ring.setFill(loading ? 0 : dwellShare(state));
    active.ring.setStrength(loading ? 0.3 : 0.65);

    // The delivery effect: the coffin lowers, earth fills the pit.
    if (closingId !== null) {
      closingTime += frameSeconds;
      const progress = closeProgress(closingTime);
      closing.coffin.position.y =
        COFFIN_HOVER_Y + (COFFIN_SUNK_Y - COFFIN_HOVER_Y) * progress.lower;
      closing.cover.position.y =
        COFFIN_SUNK_Y + (0.02 - COFFIN_SUNK_Y) * progress.fill;
      closing.cover.visible = progress.fill > 0;
      if (progress.done) {
        finishClosing();
      }
    }
  }

  function reset(): void {
    closingId = null;
    closing.group.visible = false;
    shownTarget = null;
    active.group.visible = false;
    resetAll();
  }

  return {
    group,
    update,
    delivered,
    reset,
  };
}
