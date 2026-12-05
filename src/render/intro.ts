import {
  AmbientLight,
  BufferGeometry,
  CircleGeometry,
  DoubleSide,
  Group,
  BackSide,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  Fog,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  PointLight,
  Scene,
  SphereGeometry,
  Vector3,
  AdditiveBlending,
  ConeGeometry,
} from "three";
import { sampleIntro } from "../logic/intro";
import { addChapel, addGraves, addTrees } from "./cemetery";
import { addGate, addWalls } from "./gate";
import {
  GeometryBatch,
  gradientAt,
  mixColor,
  seeded,
  smoothstep,
  type GradientStop,
} from "./geometry";
import { buildHearse } from "./hearse";
import { PALETTE } from "./palette";
import {
  CEMETERY,
  GATE_Z,
  groundGeometry,
  heightAt,
  riverCentre,
  riverGeometry,
  riverHalfWidth,
  roadCentre,
  roadGeometry,
} from "./terrain";

/** Vertical view angle, and the narrowest side-to-side view angle, in degrees. */
const BASE_FOV = 55;
const WIDE_FOV = 70;
const MAX_FOV = 90;

const SKY_RADIUS = 200;
/** End screen: the hearse is parked at the gate, the camera is far back on the road. */
const END_HEARSE = { x: -2.2, z: 10.5, heading: 2.3 };
const END_CAMERA = { x: 4, y: 3, z: -3 };
/** Where the hearse stands on the screen (-1 bottom, 1 top), and where the sun stands. */
const END_HEARSE_SCREEN_Y = -0.5;
const END_SUN_SCREEN = { x: 0.05, y: 0.62 };
/** The view looks a little ahead of the hearse, toward the chapel on the hill. */
const LOOK_AHEAD = new Vector3(0, CEMETERY.height + 3.5, 44);

/**
 * Sky gradient (VISUAL_REFERENCE.md): warm amber at the horizon, mauve in the middle,
 * blue-grey high. With only `low` and `high` it is a plain two-colour gradient.
 */
export function skyDome(
  low: Color,
  high: Color,
  spread = 0.55,
  mid?: Color,
  glow?: Color,
  /** Gradient position where the amber ends, and where the mauve is. */
  bands: { glow: number; mid: number } = { glow: 0.26, mid: 0.5 },
): Mesh {
  const geometry = new SphereGeometry(SKY_RADIUS, 20, 12);
  const position = geometry.getAttribute("position");
  const colors: number[] = [];
  const color = new Color();
  const stops: readonly GradientStop[] =
    mid === undefined && glow === undefined
      ? [
          [0, low],
          [1, high],
        ]
      : [
          [0, low],
          [bands.glow, glow ?? low],
          [bands.mid, mid ?? high],
          [1, high],
        ];
  for (let i = 0; i < position.count; i += 1) {
    const height = Math.max(0, position.getY(i) / SKY_RADIUS);
    gradientAt(stops, Math.min(1, Math.pow(height / spread, 0.7)), color);
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
  const sky = new Mesh(
    geometry,
    new MeshBasicMaterial({ vertexColors: true, side: BackSide, fog: false }),
  );
  sky.name = "sky";
  return sky;
}

/** Colours of a cloud: the lit top, and the lower edge. */
interface CloudColors {
  top: string;
  under: string;
  opacity: number;
}

const DUSK_CLOUDS: CloudColors = {
  top: PALETTE.water,
  under: PALETTE.horizonGlow,
  opacity: 0.4,
};
const DAWN_CLOUDS: CloudColors = {
  top: PALETTE.horizonGlowLight,
  under: PALETTE.water,
  opacity: 0.6,
};

/**
 * Soft wide clouds in the sky, one draw call. Each cloud is 3 flat puffs on top and a long, low
 * puff under them with the colour of the lower edge. They are children of the sky dome.
 */
export function clouds(colors: CloudColors = DUSK_CLOUDS): Mesh {
  const random = seeded(11);
  const batch = new GeometryBatch();
  const shape = new SphereGeometry(1, 12, 7);
  for (let i = 0; i < 14; i += 1) {
    const azimuth = (random() - 0.5) * 2.8;
    const elevation = 0.16 + random() * 0.5;
    const radius = SKY_RADIUS * 0.93;
    const width = 28 + random() * 30;
    const base = {
      x: radius * Math.cos(elevation) * Math.sin(azimuth),
      y: radius * Math.sin(elevation),
      z: radius * Math.cos(elevation) * Math.cos(azimuth),
      turn: azimuth,
    };
    const body = mixColor(colors.top, colors.under, 0.15 + random() * 0.15);
    for (let puff = -1; puff <= 1; puff += 1) {
      batch.add(shape, {
        ...base,
        x: base.x + Math.cos(azimuth) * puff * width * 0.5,
        y: base.y + (puff === 0 ? 1.6 : 0.4),
        z: base.z - Math.sin(azimuth) * puff * width * 0.5,
        scale: [width * (puff === 0 ? 0.55 : 0.4), 3.6 + random() * 2, 8],
        color: body,
      });
    }
    batch.add(shape, {
      ...base,
      y: base.y - 2.6,
      scale: [width * 0.95, 1.8, 7],
      color: colors.under,
    });
  }
  const mesh = new Mesh(
    batch.build(),
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: colors.opacity,
      depthWrite: false,
      fog: false,
    }),
  );
  mesh.name = "clouds";
  return mesh;
}

/** A flat disc or a fan of rays that fades to nothing at its edge. Vertex alpha. */
function glowShape(
  rays: number,
  radius: number,
  centreAlpha: number,
  color: Color,
): Mesh {
  const positions: number[] = [0, 0, 0];
  const colors: number[] = [color.r, color.g, color.b, centreAlpha];
  const index: number[] = [];
  const segments = rays > 0 ? rays * 2 : 24;
  for (let i = 0; i < segments; i += 1) {
    const angle = (i / segments) * Math.PI * 2;
    // Rays: long and short vertices take turns, so that each ray is a thin spike.
    const reach = rays > 0 && i % 2 === 1 ? radius * 0.25 : radius;
    positions.push(Math.cos(angle) * reach, Math.sin(angle) * reach, 0);
    colors.push(color.r, color.g, color.b, 0);
    index.push(0, 1 + i, 1 + ((i + 1) % segments));
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new Float32BufferAttribute(colors, 4));
  geometry.setIndex(index);
  const mesh = new Mesh(
    geometry,
    new MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      fog: false,
      blending: AdditiveBlending,
      side: DoubleSide,
    }),
  );
  mesh.renderOrder = 1;
  return mesh;
}

/** The low sun with a soft halo and rays. It faces the origin of its group. */
function dawnSun(): Group {
  const group = new Group();
  group.name = "dawn-sun";
  const sunColor = new Color(PALETTE.headlight);
  group.add(glowShape(0, 60, 0.55, sunColor));
  group.add(glowShape(16, 120, 0.3, sunColor));
  const disc = new Mesh(
    new CircleGeometry(7, 24),
    new MeshBasicMaterial({ color: sunColor, fog: false }),
  );
  disc.renderOrder = 2;
  group.add(disc);
  return group;
}

/** A few reeds and stones on both edges of the river. */
function addRiverEdge(batch: GeometryBatch): void {
  const random = seeded(41);
  const reed = new ConeGeometry(0.06, 1, 4);
  const stone = new SphereGeometry(0.35, 5, 3);
  for (let z = -100; z < 120; z += 5) {
    for (const side of [-1, 1]) {
      const x =
        riverCentre(z) + side * (riverHalfWidth(z) + 0.1 + random() * 0.6);
      const y = heightAt(x, z);
      if (random() < 0.6) {
        for (let i = 0; i < 4; i += 1) {
          batch.add(reed, {
            x: x + (random() - 0.5) * 0.7,
            y: y + 0.55,
            z: z + (random() - 0.5) * 0.7,
            scale: [1, 1.1 + random() * 0.8, 1],
            lean: (random() - 0.5) * 0.3,
            color: PALETTE.reed,
          });
        }
      } else {
        batch.add(stone, {
          x,
          y: y + 0.05,
          z,
          scale: [1 + random(), 0.6, 1 + random() * 0.6],
          turn: random() * 3,
          color: PALETTE.stoneBase,
        });
      }
    }
  }
}

export interface IntroScene {
  scene: Scene;
  camera: PerspectiveCamera;
  /** Resolves when the scene is ready. All shapes are built in code, so this is at once. */
  loaded: Promise<void>;
  /** Put the hearse and the camera where they are at `progress` (0..1). */
  update: (progress: number, ended?: boolean) => void;
  resize: (width: number, height: number) => void;
}

export function createIntroScene(): IntroScene {
  const scene = new Scene();
  scene.background = new Color(PALETTE.haze);
  scene.fog = new Fog(PALETTE.haze, 50, 235);

  const camera = new PerspectiveCamera(BASE_FOV, 1, 0.3, 450);
  const sky = skyDome(
    new Color(PALETTE.haze),
    new Color(PALETTE.skyTop),
    0.62,
    new Color(PALETTE.skyMiddle),
    new Color(PALETTE.horizonGlow),
  );
  sky.add(clouds());
  scene.add(sky);
  // The dawn sky of the end screen: warm gold at the horizon, lit clouds, and a low sun.
  const dawnSky = skyDome(
    new Color(PALETTE.horizonGlowLight),
    new Color(PALETTE.water),
    0.6,
    new Color(PALETTE.horizonGlow),
    new Color(PALETTE.headlight),
    { glow: 0.12, mid: 0.4 },
  );
  dawnSky.name = "dawn-sky";
  dawnSky.add(clouds(DAWN_CLOUDS));
  dawnSky.visible = false;
  scene.add(dawnSky);
  const sunGroup = dawnSun();
  sunGroup.visible = false;
  scene.add(sunGroup);
  const hazeDusk = new Color(PALETTE.haze);
  const hazeDawn = new Color(PALETTE.horizonGlow);

  const land = new Mesh(
    groundGeometry(),
    new MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      flatShading: true,
    }),
  );
  land.name = "ground";
  scene.add(land);
  const road = new Mesh(
    roadGeometry(),
    new MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      flatShading: true,
    }),
  );
  road.name = "road";
  scene.add(road);
  const river = new Mesh(
    riverGeometry(),
    new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.15,
      metalness: 0.1,
    }),
  );
  river.name = "river";
  scene.add(river);

  // Trees, chapel, headstones, walls and gate: one mesh with vertex colours.
  const scenery = new GeometryBatch();
  const glow = new GeometryBatch();
  addTrees(scenery);
  addWalls(scenery);
  addGate(scenery, glow);
  addChapel(scenery, glow);
  const candles = addGraves(scenery);
  addRiverEdge(scenery);
  const buildings = new Mesh(
    scenery.build(),
    new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.95,
      flatShading: true,
    }),
  );
  buildings.name = "scenery";
  scene.add(buildings);
  // Lanterns, windows and the door give their own warm light.
  const lit = new Mesh(
    glow.build(),
    new MeshBasicMaterial({ vertexColors: true }),
  );
  lit.name = "lit";
  scene.add(lit);

  // Many small candle lights: instanced emissive points and soft halos. No real lights.
  const flames = new InstancedMesh(
    new SphereGeometry(0.16, 6, 4),
    new MeshBasicMaterial({ color: PALETTE.candle }),
    candles.length,
  );
  flames.name = "candles";
  const halos = new InstancedMesh(
    new SphereGeometry(0.3, 8, 6),
    new MeshBasicMaterial({
      color: PALETTE.candle,
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
      blending: AdditiveBlending,
    }),
    candles.length,
  );
  halos.name = "candle-glow";
  const place = new Matrix4();
  candles.forEach((candle, i) => {
    place.makeTranslation(candle.x, candle.y, candle.z);
    flames.setMatrixAt(i, place);
    place.makeTranslation(candle.x, candle.y + 0.1, candle.z);
    halos.setMatrixAt(i, place);
  });
  scene.add(flames, halos);

  // Light: dim cool sky, a low warm sun at the horizon, a cool fill, one warm lamp at the gate.
  scene.add(new AmbientLight(0x8d86a8, 1.0));
  const hemisphere = new HemisphereLight(0xc9b8c0, 0x4a3f33, 1.8);
  scene.add(hemisphere);
  const hemiDusk = new Color(0xc9b8c0);
  const hemiDawn = new Color(PALETTE.horizonGlowWarm);
  const sun = new DirectionalLight(0xffb36b, 1.3);
  sun.position.set(-60, 8, 100);
  scene.add(sun);
  const moon = new DirectionalLight(0x8fa4d8, 0.7);
  moon.position.set(30, 50, -40);
  scene.add(moon);
  const lamp = new PointLight(PALETTE.horizonGlowWarm, 60, 28, 2);
  lamp.position.set(0, CEMETERY.height + 4, GATE_Z + 2);
  scene.add(lamp);

  // A key light above the hearse: the roof and the chrome line show.
  const key = new PointLight("#C8CCE8", 45, 16, 2);
  scene.add(key);

  const hearse = buildHearse();
  hearse.group.rotation.order = "YXZ";
  scene.add(hearse.group);
  hearse.headlights.intensity = 170;
  const startZ = sampleIntro(0).hearse.z;

  const look = new Vector3();

  const toSun = new Vector3();

  function update(progress: number, ended = false): void {
    const sample = sampleIntro(ended ? 1 : progress);
    if (ended) {
      sample.hearse = END_HEARSE;
      sample.camera = END_CAMERA;
    }
    dawnSky.visible = ended;
    sky.visible = !ended;
    sunGroup.visible = ended;
    scene.fog?.color.copy(ended ? hazeDawn : hazeDusk);
    if (scene.background instanceof Color) {
      scene.background.copy(ended ? hazeDawn : hazeDusk);
    }
    // The road winds: the hearse follows it. The keyframes stay straight data.
    const bend = roadCentre(sample.hearse.z);
    const slope =
      (roadCentre(sample.hearse.z + 1) - roadCentre(sample.hearse.z - 1)) / 2;
    const x = sample.hearse.x + bend;
    const z = sample.hearse.z;
    const heading = sample.hearse.heading + Math.atan(slope);
    const ground = heightAt(x, z);
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    const rise =
      heightAt(x + sin * 1.8, z + cos * 1.8) -
      heightAt(x - sin * 1.8, z - cos * 1.8);
    hearse.group.position.set(x, ground + 0.02, z);
    hearse.group.rotation.y = heading;
    hearse.group.rotation.x = -Math.atan(rise / 3.6);
    const spin = (z - startZ) / hearse.wheelRadius;
    for (const wheel of hearse.wheels) {
      wheel.rotation.x = spin;
    }
    camera.position.set(
      sample.camera.x + bend,
      sample.camera.y +
        (ended ? heightAt(sample.camera.x, sample.camera.z) : ground),
      sample.camera.z,
    );
    // On a wide landscape screen the target is lower, so the hearse sits higher in the frame.
    // At the end the light turns to warm dawn, the headlights dim, and the view tilts up so the
    // hearse, the gate and the chapel sit in the lower third under a golden sky.
    const dawn = ended ? 1 : smoothstep(0.8, 1, progress);
    hemisphere.color.copy(hemiDusk).lerp(hemiDawn, dawn);
    hemisphere.intensity = 1.8 * (1 + 0.3 * dawn);
    hearse.headlights.intensity = 170 * (1 - (ended ? 0.85 : 0.3) * dawn);
    key.position.set(x - 3, ground + 4.5, z - 3);
    key.intensity = ended ? 12 : 45;
    if (ended) {
      // A wide fixed view from outside the gate: the wall, the chapel and the dawn sky.
      // The camera looks at the hearse, then tilts up, so that the hearse is in the lower third.
      look.set(x, ground + 1, z);
      camera.lookAt(look);
      camera.rotateX(
        Math.atan(
          -END_HEARSE_SCREEN_Y * Math.tan((camera.fov * Math.PI) / 360),
        ),
      );
      camera.updateMatrixWorld();
      dawnSky.position.copy(camera.position);
      // The sun is at a fixed place on the screen, high over the chapel.
      toSun
        .set(END_SUN_SCREEN.x, END_SUN_SCREEN.y, 0.5)
        .unproject(camera)
        .sub(camera.position)
        .normalize();
      sunGroup.position.copy(camera.position).addScaledVector(toSun, 150);
      sunGroup.lookAt(camera.position);
      return;
    }
    look
      .set(x, ground + (camera.aspect > 1.6 ? 0.2 : 1.2), z)
      .lerp(LOOK_AHEAD, 0.1 - 0.04 * smoothstep(0.7, 1, progress));
    // The hearse stands in the upper part of the frame, above the title panel.
    look.y -= 2.4 * dawn;
    camera.lookAt(look);
    sky.position.copy(camera.position);
  }

  function resize(width: number, height: number): void {
    camera.aspect = width / Math.max(height, 1);
    // On a narrow (portrait) screen, widen the view so the hearse stays in frame.
    const halfWide = Math.tan((WIDE_FOV * Math.PI) / 360);
    camera.fov = Math.min(
      MAX_FOV,
      Math.max(
        BASE_FOV,
        (2 * Math.atan(halfWide / camera.aspect) * 180) / Math.PI,
      ),
    );
    camera.updateProjectionMatrix();
  }

  update(0);
  return { scene, camera, loaded: Promise.resolve(), update, resize };
}
