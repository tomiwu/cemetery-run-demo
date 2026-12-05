import {
  AmbientLight,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  Matrix4,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Scene,
  Vector3,
  type WebGLRenderer,
} from "three";
import { CONFIG } from "../config";
import type { HearseState } from "../logic/hearse";
import type { CemeteryMap } from "../logic/map";
import type { DeliveryState } from "../logic/delivery";
import { createDeliveryLayer } from "./delivery";
import { buildHearse } from "./hearse";
import { clouds, skyDome } from "./intro";
import { createRandom } from "../logic/random";
import { buildBuildings } from "./buildings";
import { patches, type Spot } from "./glow";
import {
  buildGraves,
  lanternMeshes,
  pathEdgeProps,
  type Lantern,
} from "./graves";
import { groundGeometry } from "./landscape";
import { createPumpkins } from "./pumpkins";
import { createLeafLayer } from "./leaves";
import { buildTrees } from "./trees";
import { createPopLayer } from "./pop";
import { createBreakLayer } from "./graveBreak";
import { createFader } from "./occlusion";
import { createZombieLayer } from "./zombies";
import { createClimbLayer } from "./climb";
import { createPowerUpLayer } from "./powerups";
import type { PowerUpState } from "../logic/powerups";
import type { Zombie } from "../logic/zombies";
import { PALETTE } from "./palette";
import type { QualityTargets } from "./quality";

/** Dusk colours (VISUAL_REFERENCE.md): grass ground, amber glow low in the sky, blue-grey high. */
const GROUND_COLOR = PALETTE.grassOlive;
const FOG_COLOR = PALETTE.skyMiddle;
const MOON_COLOR = PALETTE.moon;

const LOOK_HEIGHT = 0.4;
/**
 * Side shift of the view axis, as a share of the camera side offset. The full value
 * (-lookAhead / offset.z) puts the hearse on the axis. A little less keeps the hearse a bit
 * left of the middle of the screen, like in the target image.
 */
const LOOK_SIDE = (-CONFIG.camera.lookAhead / CONFIG.camera.offset.z) * 0.85;
const SHADOW_SIZE = 18;
/** Height of the point on the hearse that the fade test looks at. */
const FADE_TARGET_HEIGHT = 0.8;
/** The moon stands in the north-west (north is -z, west is -x), high in the sky. */
const MOON_OFFSET = new Vector3(-14, 26, -12);

export interface GameScene {
  scene: Scene;
  camera: PerspectiveCamera;
  /** The lights, the fog and the shadows that an auto-quality level changes. */
  quality: QualityTargets;
  /** Resolves when the models are in the scene. */
  loaded: Promise<void>;
  /** Put the hearse and the light where the state says, and move the camera. */
  update: (
    hearse: HearseState,
    zombies: readonly Zombie[],
    frameSeconds: number,
    delivery: DeliveryState,
    inside: number,
    powerUps: PowerUpState,
  ) => void;
  /** The hearse took a power-up box: a pop of sparkles where the box stood. */
  boxTaken: (id: number) => void;
  /** A zombie at (x, z) climbs into the hearse: it jumps to the rear door and slides in. */
  climbIn: (x: number, z: number) => void;
  /** A zombie flies out of the rear door at (x, z), lands at (toX, toZ) and pops there. */
  throwOut: (x: number, z: number, toX: number, toZ: number) => void;
  /** A coffin was delivered to this grave: the coffin lowers and earth fills the pit. */
  delivered: (graveId: number) => void;
  /** A zombie was hit: start the pop effect. */
  pop: (zombie: Zombie) => void;
  /** A grave broke: the stone goes, stone pieces and dust fly, rubble stays, the candle goes out. */
  breakGrave: (id: number, x: number, z: number) => void;
  /** A new round: all graves stand again and all candles burn. The delivery effects stop. */
  resetGraves: () => void;
  /** The hearse bumped a wall or a tree: a small dust puff. */
  puff: (x: number, z: number) => void;
  /** Shake the camera: a small height in metres for a short time in seconds. */
  shake: (amplitude: number, seconds: number) => void;
  /** Fewer drifting leaves, for players who ask for less motion. */
  setReducedMotion: (reduced: boolean) => void;
  /** Put the camera at once at its place for this state (no smooth follow). */
  snap: (hearse: HearseState) => void;
  resize: (width: number, height: number) => void;
}

export function createGameScene(
  renderer: WebGLRenderer,
  map: CemeteryMap,
  /** Gets the load progress of the models, 0..1. */
  onModelProgress: (fraction: number) => void = () => undefined,
  reducedMotion = false,
): GameScene {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const scene = new Scene();
  scene.background = new Color(FOG_COLOR);
  const fog = new Fog(FOG_COLOR, CONFIG.quality.levels.high.fogNear, 130);
  scene.fog = fog;
  const camera = new PerspectiveCamera(CONFIG.camera.fov, 1, 0.5, 300);

  // Dusk sky: amber at the horizon, mauve, then blue-grey.
  const sky = skyDome(
    new Color(PALETTE.haze),
    new Color(PALETTE.skyTop),
    0.13,
    new Color(PALETTE.skyMiddle),
    new Color(PALETTE.horizonGlow),
    // Amber only in the lowest part of the sky, then mauve, then blue-grey.
    { glow: 0.06, mid: 0.2 },
  );
  sky.add(clouds());
  scene.add(sky);

  // Grass far away, and the fine ground with the dirt paths near the walls.
  const outer = new Mesh(
    new PlaneGeometry(900, 900),
    new MeshStandardMaterial({ color: PALETTE.grassOlive, roughness: 1 }),
  );
  outer.name = "ground-far";
  outer.rotation.x = -Math.PI / 2;
  outer.position.y = -0.03;
  outer.receiveShadow = true;
  scene.add(outer);
  const ground = new Mesh(
    groundGeometry(map.roads),
    new MeshStandardMaterial({
      vertexColors: true,
      color: GROUND_COLOR,
      roughness: 1,
    }),
  );
  ground.material.color.set("#ffffff");
  ground.name = "ground";
  ground.receiveShadow = true;
  scene.add(ground);

  const buildings = buildBuildings(map);
  scene.add(buildings.group);
  const graves = buildGraves(map.graves, CONFIG.map.seed + 31);
  scene.add(graves.group);
  const pumpkins = createPumpkins(map.pumpkins, onModelProgress);
  scene.add(pumpkins.group);
  // Slow dry leaves in the air around the hearse.
  const leafLayer = createLeafLayer(reducedMotion);
  scene.add(leafLayer.mesh);
  let leafClock = 0;
  const trees = buildTrees(map, CONFIG.map.seed + 61);
  scene.add(trees.group);
  // Trees and lamp posts that are between the camera and the hearse fade out.
  const fader = createFader([...trees.fadeables, ...buildings.fadeables]);

  // Candle lanterns on the graves and along the main road (decoration only, PRD D21).
  const mainRoad = map.roads[0];
  const edge =
    mainRoad === undefined
      ? undefined
      : pathEdgeProps(mainRoad, CONFIG.map.seed + 91);
  if (edge !== undefined) {
    scene.add(edge.group);
  }
  const lanterns: Lantern[] = [...graves.lanterns, ...(edge?.lanterns ?? [])];
  const lanternLayer = lanternMeshes(lanterns, true);
  scene.add(lanternLayer.group);

  // Low ground fog between the graves.
  const fogRandom = createRandom(CONFIG.map.seed + 77);
  const fogSpots: Spot[] = [];
  for (let i = 0; i < 30; i += 1) {
    fogSpots.push({
      x: (fogRandom() - 0.5) * 2 * (map.bounds.maxX + 6),
      y: 0.35 + fogRandom() * 0.5,
      z: (fogRandom() - 0.5) * 2 * (map.bounds.maxZ + 6),
      size: 9 + fogRandom() * 9,
    });
  }
  const groundFog = patches(fogSpots, {
    color: PALETTE.skyMiddle,
    opacity: 0.3,
    additive: false,
    power: 1.2,
  });
  groundFog.name = "ground-fog";
  scene.add(groundFog);
  // 8 large soft low fog planes between the grave rows, about 0.5 m above the ground. They
  // drift slowly. They stand still for players who ask for less motion.
  const wispSpots: Spot[] = [];
  for (let i = 0; i < 8; i += 1) {
    wispSpots.push({
      x: (i % 2 === 0 ? -1 : 1) * (6 + fogRandom() * 8),
      y: 0.5 + fogRandom() * 0.15,
      z: -24 + i * 6.5 + fogRandom() * 3,
      size: 9 + fogRandom() * 4,
    });
  }
  const wisps = patches(wispSpots, {
    color: "#8A8580",
    opacity: 0.2,
    additive: false,
    power: 1.2,
  });
  wisps.name = "fog-wisps";
  scene.add(wisps);
  let motionReduced = reducedMotion;
  let fogClock = 0;
  const wispMatrix = new Matrix4();
  function driftWisps(seconds: number): void {
    fogClock += motionReduced ? 0 : Math.max(0, seconds);
    wispSpots.forEach((spot, i) => {
      wispMatrix.makeScale(spot.size, 1, spot.size);
      wispMatrix.setPosition(
        spot.x + 2.5 * Math.sin(fogClock * 0.12 + i * 1.7),
        spot.y,
        spot.z + 1.5 * Math.cos(fogClock * 0.09 + i * 2.3),
      );
      wisps.setMatrixAt(i, wispMatrix);
    });
    wisps.instanceMatrix.needsUpdate = true;
  }
  driftWisps(0);

  const deliveryLayer = createDeliveryLayer(map);
  scene.add(deliveryLayer.group);
  const zombieLayer = createZombieLayer();
  scene.add(zombieLayer.group);
  const popLayer = createPopLayer(CONFIG.spawn.seed + 101);
  scene.add(popLayer.group);
  const climbLayer = createClimbLayer(popLayer.burst);
  scene.add(climbLayer.group);
  const breakLayer = createBreakLayer(CONFIG.spawn.seed + 131);
  scene.add(breakLayer.group);
  const powerUpLayer = createPowerUpLayer(CONFIG.spawn.seed + 151);
  scene.add(powerUpLayer.group);

  // Cool blue fill from the sky, a warm ground bounce.
  scene.add(new AmbientLight(0x9a9080, 1.4));
  scene.add(new HemisphereLight(0xb0a494, 0x6a5a40, 1.9));

  // Cold moonlight. Only the hearse and the chapel cast a shadow.
  const moon = new DirectionalLight(MOON_COLOR, 1.4);
  moon.castShadow = true;
  moon.shadow.mapSize.set(1024, 1024);
  moon.shadow.camera.left = -SHADOW_SIZE;
  moon.shadow.camera.right = SHADOW_SIZE;
  moon.shadow.camera.top = SHADOW_SIZE;
  moon.shadow.camera.bottom = -SHADOW_SIZE;
  moon.shadow.camera.near = 1;
  moon.shadow.camera.far = 80;
  moon.shadow.bias = -0.0004;
  scene.add(moon, moon.target);

  const hearse = buildHearse();
  hearse.group.traverse((object) => {
    if (object instanceof Mesh) {
      object.castShadow = true;
      // Deep black glossy paint: the dusk sky shows on the roof and the bonnet.
      if (object.name === "body") {
        const paint = object.material as MeshStandardMaterial;
        paint.envMapIntensity = 3.2;
        paint.metalness = 0.6;
        paint.roughness = 0.25;
        paint.color.set(PALETTE.hearseBody);
        // A faint sky sheen, so the roof and the bonnet do not read flat.
        paint.emissive.set("#5A5354");
        paint.emissiveIntensity = 0.1;
      }
      // The windows, the chrome line and the curtains must read in the dusk light.
      const material = object.material as MeshStandardMaterial;
      if (object.name === "window") {
        material.envMapIntensity = 4;
        material.emissive.set("#1C1E22");
        material.emissiveIntensity = 0.6;
      } else if (object.name === "chrome") {
        material.envMapIntensity = 3;
        material.emissive.set("#5A5A5A");
      } else if (object.name === "curtain") {
        material.emissive.set("#E8E0CF");
        material.emissiveIntensity = 0.08;
      }
    }
  });
  hearse.group.add(climbLayer.heads);
  scene.add(hearse.group);

  const offset = new Vector3(
    CONFIG.camera.offset.x,
    CONFIG.camera.offset.y,
    CONFIG.camera.offset.z,
  );
  const focus = new Vector3();
  /** The followed camera place, without the shake. */
  const base = new Vector3();
  let shakeAmplitude = 0;
  let shakeSeconds = 0;
  let shakeLeft = 0;
  let shakeClock = 0;
  const anchor = new Vector3();
  const wanted = new Vector3();
  let wheelAngle = 0;
  /** Extra look-ahead on a wide screen: the view tilts up and a band of sky shows. */
  let lookExtra = 0;

  function placeHearse(state: HearseState, frameSeconds: number): void {
    hearse.group.position.set(state.x, 0, state.z);
    hearse.group.rotation.y = state.heading;
    wheelAngle += (state.speed * frameSeconds) / hearse.wheelRadius;
    for (const wheel of hearse.wheels) {
      wheel.rotation.x = wheelAngle;
    }
    moon.position.set(state.x, 0, state.z).add(MOON_OFFSET);
    moon.target.position.set(state.x, 0, state.z);
    anchor.set(state.x, 0, state.z);
    // The camera looks a little ahead (north) of the hearse, so the sky and tree line show.
    focus.set(
      state.x + CONFIG.camera.offset.x * LOOK_SIDE,
      LOOK_HEIGHT,
      state.z - CONFIG.camera.lookAhead - lookExtra,
    );
  }

  /** The camera is at the base place plus a small, fast shake that fades out. */
  function pointCamera(frameSeconds: number): void {
    camera.position.copy(base);
    if (shakeLeft > 0) {
      shakeClock += frameSeconds;
      shakeLeft = Math.max(0, shakeLeft - frameSeconds);
      const fade = shakeLeft / shakeSeconds;
      camera.position.y += shakeAmplitude * fade * Math.sin(shakeClock * 90);
      camera.position.x += shakeAmplitude * fade * Math.cos(shakeClock * 70);
    }
    // The camera stays inside the wall plus a margin, so that the wall top does not cover the hearse.
    const reachX = CONFIG.map.width / 2 + CONFIG.camera.wallMargin;
    const reachZ = CONFIG.map.length / 2 + CONFIG.camera.wallMargin;
    camera.position.x = Math.min(Math.max(camera.position.x, -reachX), reachX);
    camera.position.z = Math.min(Math.max(camera.position.z, -reachZ), reachZ);
    camera.lookAt(focus);
    sky.position.copy(camera.position);
  }

  function update(
    state: HearseState,
    zombies: readonly Zombie[],
    frameSeconds: number,
    delivery: DeliveryState,
    inside: number,
    powerUps: PowerUpState,
  ): void {
    placeHearse(state, frameSeconds);
    powerUpLayer.update(powerUps.boxes, powerUps.active, state, frameSeconds);
    climbLayer.update(state, inside, frameSeconds);
    deliveryLayer.update(delivery, frameSeconds);
    popLayer.update(frameSeconds);
    leafClock += Math.max(0, frameSeconds);
    leafLayer.update(leafClock, state, camera.position);
    driftWisps(frameSeconds);
    breakLayer.update(frameSeconds);
    zombieLayer.update(zombies, frameSeconds, popLayer.squashed());
    wanted.copy(anchor).add(offset);
    const k = 1 - Math.exp(-CONFIG.camera.follow * Math.max(0, frameSeconds));
    base.lerp(wanted, k);
    pointCamera(Math.max(0, frameSeconds));
    fader.update(
      camera.position,
      { x: state.x, y: FADE_TARGET_HEIGHT, z: state.z },
      frameSeconds,
    );
  }

  function breakGrave(id: number, x: number, z: number): void {
    graves.breakGrave(id);
    breakLayer.breakAt(x, z);
    lanterns.forEach((lantern, index) => {
      if (lantern.graveId === id) {
        lanternLayer.extinguish(index);
      }
    });
  }

  function shake(amplitude: number, seconds: number): void {
    shakeAmplitude = amplitude;
    shakeSeconds = Math.max(seconds, 1e-3);
    shakeLeft = seconds;
  }

  function snap(state: HearseState): void {
    placeHearse(state, 0);
    base.copy(anchor).add(offset);
    shakeLeft = 0;
    pointCamera(0);
  }

  function resize(width: number, height: number): void {
    camera.aspect = width / Math.max(height, 1);
    // On a narrow (portrait) screen, widen the view so the hearse and the ground ahead stay in frame.
    const halfWide = Math.tan((CONFIG.camera.wideFov * Math.PI) / 360);
    camera.fov = Math.min(
      CONFIG.camera.maxFov,
      Math.max(
        CONFIG.camera.fov,
        (2 * Math.atan(halfWide / camera.aspect) * 180) / Math.PI,
      ),
    );
    camera.updateProjectionMatrix();
    lookExtra =
      camera.aspect >= CONFIG.camera.landscapeAspect
        ? CONFIG.camera.landscapeLookExtra
        : 0;
    // A wide (landscape) view is short: the camera goes a little higher.
    offset.y =
      CONFIG.camera.offset.y +
      (camera.aspect >= CONFIG.camera.landscapeAspect
        ? CONFIG.camera.landscapeLift
        : 0);
  }

  snap({ ...map.hearseStart, speed: 0 });
  const loaded = Promise.all([zombieLayer.loaded, pumpkins.loaded]).then(
    () => undefined,
  );
  // The real point lights, the ones near the chapel first: a low level keeps only these.
  const pointLights: PointLight[] = [];
  scene.traverse((object) => {
    if (object instanceof PointLight) {
      pointLights.push(object);
    }
  });
  const chapelPlace = new Vector3(map.chapel.x, 0, map.chapel.z);
  const distance = (light: PointLight): number =>
    light.getWorldPosition(new Vector3()).distanceTo(chapelPlace);
  pointLights.sort((a, b) => distance(a) - distance(b));
  return {
    scene,
    camera,
    quality: { scene, moon, fog, pointLights },
    loaded,
    update,
    boxTaken: powerUpLayer.taken,
    delivered: deliveryLayer.delivered,
    pop: popLayer.hit,
    breakGrave,
    resetGraves: () => {
      graves.reset();
      lanternLayer.relight();
      deliveryLayer.reset();
      climbLayer.reset();
      powerUpLayer.reset();
    },
    climbIn: climbLayer.climbIn,
    throwOut: climbLayer.throwOut,
    puff: breakLayer.puffAt,
    shake,
    snap,
    setReducedMotion: (reduced) => {
      motionReduced = reduced;
      leafLayer.setReduced(reduced);
    },
    resize,
  };
}
