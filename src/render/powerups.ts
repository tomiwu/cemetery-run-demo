import {
  AdditiveBlending,
  BoxGeometry,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  DynamicDrawUsage,
  Float32BufferAttribute,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  PointLight,
  Quaternion,
  SRGBColorSpace,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { CONFIG } from "../config";
import type { HearseState } from "../logic/hearse";
import type { ActivePowerUp, PowerBox } from "../logic/powerups";
import { createRandom } from "../logic/random";
import { patches } from "./glow";
import { PALETTE } from "./palette";

/**
 * The look of the power-ups (PRD D20, docs/VISUAL_REFERENCE.md): floating, turning "?" boxes in warm
 * gold with a dark outline, a small pop of sparkles when one is taken, two exhaust flames and light
 * speed lines for the boost, and a cartoon flame cone for the flamethrower. All effects are
 * instanced or merged: the boxes, the sparkles, the flames and the lines are one draw call each.
 * Nothing is created or destroyed during play. No gore, no blood.
 */

const DRAW = CONFIG.powerUps.draw;
const FLAME = CONFIG.powerUps.flame;
/** Boxes that can stand at once: the normal number and a test box. */
const MAX_BOXES = CONFIG.powerUps.boxCount + 2;
/** Tongues of flame in the cone, and lines of the boost. */
const TONGUES = 16;
const LINES = 14;
/** The rear of the hearse model and the height of the exhaust pipes (m). */
const REAR_Z = -2.62;
const EXHAUST_Y = 0.34;
const EXHAUST_X = 0.55;
/** The flame light: peak intensity, reach in metres, and height. */
const LIGHT_INTENSITY = 14;
const LIGHT_REACH = 9;
const LIGHT_HEIGHT = 1.1;

export interface PowerUpLayer {
  /** The boxes and the sparkles. Add it to the scene. */
  group: Group;
  /** The effects that follow the hearse (flames, lines, light). They are part of `group`. */
  update: (
    boxes: readonly PowerBox[],
    active: ActivePowerUp | null,
    hearse: HearseState,
    frameSeconds: number,
  ) => void;
  /** The hearse took a box: a pop of sparkles at the place where it stood. */
  taken: (id: number) => void;
  /** A new round: no sparkles and no effects. */
  reset: () => void;
}

/** A box face: warm gold with a dark outline and a dark "?" drawn with paths (no text). */
function questionTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  if (context !== null) {
    context.fillStyle = PALETTE.boxOutline;
    context.fillRect(0, 0, size, size);
    const gold = context.createLinearGradient(0, 0, 0, size);
    gold.addColorStop(0, "#F4C766");
    gold.addColorStop(1, PALETTE.boxGold);
    context.fillStyle = gold;
    context.fillRect(8, 8, size - 16, size - 16);
    context.strokeStyle = PALETTE.boxOutline;
    context.fillStyle = PALETTE.boxOutline;
    context.lineWidth = 15;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.beginPath();
    context.arc(64, 48, 19, Math.PI * 0.95, Math.PI * 2.5);
    context.lineTo(64, 80);
    context.stroke();
    context.beginPath();
    context.arc(64, 100, 8.5, 0, Math.PI * 2);
    context.fill();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/** A cone with its base at the origin and its apex at `length` along +z (`dir` 1) or -z (-1). */
function flameCone(
  radius: number,
  length: number,
  color: string,
  at: Vector3,
  dir: 1 | -1,
): BufferGeometry {
  const cone = new ConeGeometry(radius, length, 7, 1, true);
  cone.translate(0, length / 2, 0);
  cone.rotateX(dir === 1 ? Math.PI / 2 : -Math.PI / 2);
  cone.translate(at.x, at.y, at.z);
  const tint = new Color(color);
  const count = cone.getAttribute("position").count;
  const colors: number[] = [];
  for (let i = 0; i < count; i += 1) {
    colors.push(tint.r, tint.g, tint.b);
  }
  cone.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return cone;
}

/** One merged mesh, drawn additively, that is not lit. */
function glowMesh(
  geometry: BufferGeometry,
  opacity: number,
  name: string,
): Mesh {
  const mesh = new Mesh(
    geometry,
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
  );
  mesh.name = name;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  mesh.visible = false;
  return mesh;
}

export function createPowerUpLayer(seed: number): PowerUpLayer {
  const group = new Group();
  group.name = "power-ups";
  const random = createRandom(seed);

  // The boxes: one cube geometry, one shared material, one instanced mesh.
  const cube = new BoxGeometry(DRAW.size, DRAW.size, DRAW.size);
  const boxes = new InstancedMesh(
    cube,
    new MeshBasicMaterial({ map: questionTexture() }),
    MAX_BOXES,
  );
  boxes.name = "power-up-boxes";
  boxes.instanceMatrix.setUsage(DynamicDrawUsage);
  boxes.frustumCulled = false;
  boxes.count = 0;
  group.add(boxes);
  // A warm pool of light on the ground under each box (one instanced mesh, additive).
  const pools = patches(
    Array.from({ length: MAX_BOXES }, () => ({ x: 0, y: 0.06, z: 0, size: 0 })),
    { color: PALETTE.boxGlow, opacity: 0.7, additive: true, power: 1.6 },
  );
  pools.name = "power-up-glow";
  pools.instanceMatrix.setUsage(DynamicDrawUsage);
  pools.count = 0;
  group.add(pools);

  // Sparkles: small gold diamonds in a pool.
  const pieces = DRAW.maxBursts * DRAW.sparkles;
  const sparkles = new InstancedMesh(
    new OctahedronGeometry(0.09, 0),
    new MeshBasicMaterial({ color: PALETTE.flameCore }),
    pieces,
  );
  sparkles.name = "power-up-sparkles";
  sparkles.instanceMatrix.setUsage(DynamicDrawUsage);
  sparkles.frustumCulled = false;
  group.add(sparkles);
  interface Sparkle {
    age: number;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    spin: number;
  }
  const slots: (Sparkle | null)[] = Array.from({ length: pieces }, () => null);
  const hidden = new Matrix4().makeScale(0, 0, 0);
  const tint = new Color();
  for (let i = 0; i < pieces; i += 1) {
    sparkles.setMatrixAt(i, hidden);
    sparkles.setColorAt(i, tint.set(PALETTE.boxGold));
  }

  // Effects that follow the hearse: local +z is forward.
  const follow = new Group();
  follow.name = "power-up-effects";
  group.add(follow);

  const exhaust = glowMesh(
    mergeGeometries([
      flameCone(
        0.2,
        1.3,
        PALETTE.flameOrange,
        new Vector3(-EXHAUST_X, EXHAUST_Y, REAR_Z),
        -1,
      ),
      flameCone(
        0.2,
        1.3,
        PALETTE.flameOrange,
        new Vector3(EXHAUST_X, EXHAUST_Y, REAR_Z),
        -1,
      ),
      flameCone(
        0.1,
        0.8,
        PALETTE.flameCore,
        new Vector3(-EXHAUST_X, EXHAUST_Y, REAR_Z),
        -1,
      ),
      flameCone(
        0.1,
        0.8,
        PALETTE.flameCore,
        new Vector3(EXHAUST_X, EXHAUST_Y, REAR_Z),
        -1,
      ),
    ]),
    0.85,
    "boost-exhaust",
  );
  follow.add(exhaust);

  const lines = new InstancedMesh(
    new BoxGeometry(0.035, 0.035, 2),
    new MeshBasicMaterial({
      color: PALETTE.speedLine,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
    LINES,
  );
  lines.name = "boost-lines";
  lines.instanceMatrix.setUsage(DynamicDrawUsage);
  lines.frustumCulled = false;
  lines.visible = false;
  follow.add(lines);
  const lineSpots = Array.from({ length: LINES }, (_, index) => ({
    side: index % 2 === 0 ? -1 : 1,
    x: 1.5 + random() * 2.8,
    y: 0.25 + random() * 1.5,
    phase: random(),
    speed: 0.8 + random() * 0.5,
  }));

  // The flame: a soft wide cone and tongues that fly out of the nose and grow.
  const spread = Math.tan((FLAME.halfAngleDeg * Math.PI) / 180);
  const cone = glowMesh(
    mergeGeometries([
      flameCone(
        spread * FLAME.range * 0.8,
        FLAME.range,
        PALETTE.flameOrange,
        new Vector3(0, 0.55, FLAME.muzzle + FLAME.range),
        -1,
      ),
      flameCone(
        spread * FLAME.range * 0.4,
        FLAME.range * 0.8,
        PALETTE.flameYellow,
        new Vector3(0, 0.55, FLAME.muzzle + FLAME.range * 0.8),
        -1,
      ),
    ]),
    0.28,
    "flame-cone",
  );
  follow.add(cone);
  const tongueShape = new ConeGeometry(0.42, 1.5, 6, 1);
  tongueShape.translate(0, 0.75, 0);
  tongueShape.rotateX(Math.PI / 2);
  const tongues = new InstancedMesh(
    tongueShape,
    new MeshBasicMaterial({
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
    TONGUES,
  );
  tongues.name = "flame-tongues";
  tongues.instanceMatrix.setUsage(DynamicDrawUsage);
  tongues.frustumCulled = false;
  tongues.visible = false;
  follow.add(tongues);
  const tongueSpots = Array.from({ length: TONGUES }, (_, index) => {
    const spot = {
      phase: (index + random() * 0.6) / TONGUES,
      side: (random() - 0.5) * 2,
      lift: random(),
      speed: 1.3 + random() * 0.6,
    };
    tongues.setColorAt(
      index,
      tint.set(
        index % 3 === 0
          ? PALETTE.flameYellow
          : index % 3 === 1
            ? PALETTE.flameOrange
            : PALETTE.flameCore,
      ),
    );
    return spot;
  });
  // The light is always in the scene (intensity 0 when off), so the shaders never change.
  const light = new PointLight(PALETTE.flameOrange, 0, LIGHT_REACH, 2);
  light.name = "flame-light";
  light.position.set(0, LIGHT_HEIGHT, FLAME.muzzle + 1.8);
  follow.add(light);

  const lastPlace = new Map<number, { x: number; z: number }>();
  let lastHearse = { x: 0, z: 0 };
  let clock = 0;
  const matrix = new Matrix4();
  const place = new Vector3();
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const scale = new Vector3();
  const flip = new Quaternion().setFromAxisAngle(
    new Vector3(1, 0, 1).normalize(),
    0.35,
  );

  function updateBoxes(list: readonly PowerBox[]): void {
    const shown = Math.min(list.length, MAX_BOXES);
    boxes.count = shown;
    pools.count = shown;
    lastPlace.clear();
    for (let i = 0; i < shown; i += 1) {
      const box = list[i];
      if (box === undefined) {
        continue;
      }
      lastPlace.set(box.id, { x: box.x, z: box.z });
      const bob =
        Math.sin(clock * DRAW.bobSpeed + box.id * 1.7) * DRAW.bobHeight;
      turn.setFromAxisAngle(up, clock * DRAW.turnSpeed + box.id);
      // A slight tilt, so that the cube does not look flat.
      boxes.setMatrixAt(
        i,
        matrix.compose(
          place.set(box.x, DRAW.floatHeight + bob, box.z),
          turn.multiply(flip),
          scale.set(1, 1, 1),
        ),
      );
      const glow = 3.2 + Math.sin(clock * 3 + box.id) * 0.4;
      pools.setMatrixAt(
        i,
        matrix.makeScale(glow, 1, glow).setPosition(box.x, 0.06, box.z),
      );
    }
    boxes.instanceMatrix.needsUpdate = true;
    pools.instanceMatrix.needsUpdate = true;
  }

  function updateSparkles(dt: number): void {
    let any = false;
    for (let i = 0; i < pieces; i += 1) {
      const piece = slots[i];
      if (piece === null || piece === undefined) {
        continue;
      }
      piece.age += dt;
      const t = piece.age / DRAW.sparkleSeconds;
      if (t >= 1) {
        slots[i] = null;
        sparkles.setMatrixAt(i, hidden);
        any = true;
        continue;
      }
      const shrink = 1 - t * t;
      sparkles.setMatrixAt(
        i,
        matrix.compose(
          place.set(
            piece.x + piece.vx * piece.age,
            piece.y + piece.vy * piece.age - 4 * piece.age * piece.age,
            piece.z + piece.vz * piece.age,
          ),
          turn.setFromAxisAngle(up, piece.spin * piece.age),
          scale.set(shrink, shrink, shrink),
        ),
      );
      any = true;
    }
    if (any) {
      sparkles.instanceMatrix.needsUpdate = true;
    }
  }

  function taken(id: number): void {
    const at = lastPlace.get(id) ?? lastHearse;
    let made = 0;
    for (let i = 0; i < pieces && made < DRAW.sparkles; i += 1) {
      if (slots[i] !== null) {
        continue;
      }
      const angle = (made / DRAW.sparkles) * Math.PI * 2 + random() * 0.4;
      const speed = 1.6 + random() * 1.6;
      slots[i] = {
        age: 0,
        x: at.x,
        y: DRAW.floatHeight,
        z: at.z,
        vx: Math.sin(angle) * speed,
        vy: 1.5 + random() * 2,
        vz: Math.cos(angle) * speed,
        spin: 6 + random() * 6,
      };
      made += 1;
    }
  }

  function updateBoost(on: boolean): void {
    exhaust.visible = on;
    lines.visible = on;
    if (!on) {
      return;
    }
    // The exhaust flames flicker in length. The lines run from the front to the back.
    exhaust.scale.set(
      1,
      1,
      0.8 + 0.35 * Math.sin(clock * 38) * Math.sin(clock * 23 + 1),
    );
    for (let i = 0; i < LINES; i += 1) {
      const spot = lineSpots[i];
      if (spot === undefined) {
        continue;
      }
      const run = (clock * spot.speed * 1.6 + spot.phase) % 1;
      const z = 7 - run * 15;
      const fade = Math.sin(run * Math.PI);
      lines.setMatrixAt(
        i,
        matrix.compose(
          place.set(spot.side * spot.x, spot.y, z),
          turn.identity(),
          scale.set(1, 1, 0.2 + fade * 1.4),
        ),
      );
    }
    lines.instanceMatrix.needsUpdate = true;
  }

  function updateFlame(on: boolean): void {
    cone.visible = on;
    tongues.visible = on;
    light.intensity = on
      ? LIGHT_INTENSITY *
        (0.75 + 0.25 * Math.sin(clock * 31) * Math.sin(clock * 17))
      : 0;
    if (!on) {
      return;
    }
    const flicker = 0.92 + 0.08 * Math.sin(clock * 45);
    cone.scale.set(flicker, flicker, 1);
    for (let i = 0; i < TONGUES; i += 1) {
      const spot = tongueSpots[i];
      if (spot === undefined) {
        continue;
      }
      const run = (clock * spot.speed + spot.phase) % 1;
      const along = FLAME.muzzle + run * FLAME.range * 0.92;
      const width = spread * (along - FLAME.muzzle) * 0.55;
      const grow = (0.35 + 1.1 * run) * (1 - run * run * run);
      turn.setFromAxisAngle(
        up,
        spot.side * 0.12 * (1 + Math.sin(clock * 20 + i)),
      );
      matrix.compose(
        place.set(
          spot.side * width,
          0.45 + spot.lift * 0.5 + run * 0.35,
          along,
        ),
        turn,
        scale.set(
          grow,
          grow,
          grow * (1.1 + 0.2 * Math.sin(clock * 27 + i * 2)),
        ),
      );
      tongues.setMatrixAt(i, matrix);
    }
    tongues.instanceMatrix.needsUpdate = true;
    if (tongues.instanceColor) {
      tongues.instanceColor.needsUpdate = true;
    }
  }

  function update(
    list: readonly PowerBox[],
    active: ActivePowerUp | null,
    hearse: HearseState,
    frameSeconds: number,
  ): void {
    const dt = Math.min(Math.max(frameSeconds, 0), 0.1);
    clock += dt;
    lastHearse = { x: hearse.x, z: hearse.z };
    updateBoxes(list);
    updateSparkles(dt);
    follow.position.set(hearse.x, 0, hearse.z);
    follow.rotation.y = hearse.heading;
    updateBoost(active?.type === "boost");
    updateFlame(active?.type === "flame");
  }

  function reset(): void {
    for (let i = 0; i < pieces; i += 1) {
      slots[i] = null;
      sparkles.setMatrixAt(i, hidden);
    }
    sparkles.instanceMatrix.needsUpdate = true;
    updateBoost(false);
    updateFlame(false);
  }

  return { group, update, taken, reset };
}
