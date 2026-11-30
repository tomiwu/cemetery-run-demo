import "./styles.css";
import { Vector3, WebGLRenderer, type Camera, type Scene } from "three";
import { CONFIG } from "./config";
import { blendHearse, type HearseState } from "./logic/hearse";
import { pickupZone } from "./logic/delivery";
import { createInput } from "./logic/input";
import { introProgress } from "./logic/intro";
import { buildMap } from "./logic/map";
import { createRandom } from "./logic/random";
import { initialState, next, type SessionEvent } from "./logic/session";
import { waveParams } from "./logic/waves";
import { createWorld, stepWorld, type World } from "./logic/world";
import { createGameScene } from "./render/game";
import { createIntroScene } from "./render/intro";
import { createJoystick } from "./ui/joystick";
import { edgeArrow } from "./ui/edgeArrow";
import { createScreens, type Goal } from "./ui/screens";

/** The edge arrow stays this far (px) from the screen edge, and from the top (the HUD is there). */
const EDGE_MARGIN = 44;
const EDGE_TOP = 96;

const canvas = document.querySelector<HTMLCanvasElement>("#game");
const ui = document.querySelector<HTMLElement>("#ui");
if (!canvas || !ui) {
  throw new Error("Page host elements are missing.");
}

const renderer = new WebGLRenderer({ canvas, antialias: true });
// `?test=1` draws at pixel ratio 1: software WebGL in CI is too slow at a higher ratio.
const testMode =
  new URLSearchParams(window.location.search).get("test") === "1";
renderer.setPixelRatio(testMode ? 1 : Math.min(window.devicePixelRatio, 2));

const intro = createIntroScene();
const map = buildMap(CONFIG.map);
const game = createGameScene(renderer, map);
let gameLoaded = false;
game.loaded
  .then(() => {
    gameLoaded = true;
  })
  .catch((error: unknown) => {
    console.error("Cannot load the cemetery.", error);
  });
const input = createInput(CONFIG.joystick);
createJoystick(canvas, input);

let rounds = 0;
let rng = createRandom(CONFIG.spawn.seed);
let world: World = createWorld(map, rng);
let previousHearse: HearseState = world.hearse;
let accumulator = 0;
/** Test hook: the real-time logic stands still, so that a test sets the state with `advance`. */
let logicHeld = false;
/** The last bump event and the number of bumps (test hook). */
let lastBump: { x: number; z: number; impact: number; count: number } | null =
  null;
let bumpCount = 0;
/** Players who ask for less motion get no camera shake. */
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

function resize(): void {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height, false);
  intro.resize(width, height);
  game.resize(width, height);
}
window.addEventListener("resize", resize);
resize();

let state = initialState();
function send(event: SessionEvent): void {
  const target = next(state, event);
  if (target !== state) {
    state = target;
    if (state === "playing") {
      // A new seed for each round, and the same seeds in each test run.
      rounds += 1;
      rng = createRandom(CONFIG.spawn.seed + rounds);
      world = createWorld(map, rng);
      showHud(world);
      previousHearse = world.hearse;
      accumulator = 0;
      input.reset();
      game.snap(world.hearse);
      game.resetGraves();
      lastBump = null;
    }
    screens.show(state);
  }
}
const screens = createScreens(ui, send);
screens.show(state);

// The intro clock starts when the models are in the scene.
let introElapsed = 0;
let lastTime: number | null = null;
let progress = 0;
let sceneLoaded = false;
let frozenProgress: number | null = null;
intro.loaded
  .then(() => {
    sceneLoaded = true;
  })
  .catch((error: unknown) => {
    console.error("Cannot load the scene.", error);
    sceneLoaded = true;
  });

const query = new URLSearchParams(window.location.search);
const debug = query.get("debug") === "1";
/** Draw calls of the last frame (shadow passes included). */
let lastDrawCalls = 0;
let debugFrames = 0;

function draw(target: Scene, camera: Camera): void {
  renderer.render(target, camera);
  lastDrawCalls = renderer.info.render.calls;
  debugFrames += 1;
  if (debug && debugFrames % 120 === 0) {
    console.info(`draw calls: ${String(lastDrawCalls)}`);
  }
}

if (query.get("test") === "1") {
  // `?test=1&hold=<0..1>` holds the intro at that progress from the first frame,
  // so a slow software-WebGL test run cannot miss the intro state. Players never send it.
  const hold = Number(query.get("hold"));
  if (query.has("hold") && hold >= 0 && hold <= 1) {
    frozenProgress = hold;
  }
  window.__game = {
    state: () => state,
    introProgress: () => progress,
    freezeIntro: (value) => {
      if (value === null && frozenProgress !== null) {
        // Continue from the held point, not from the start.
        introElapsed = frozenProgress * CONFIG.introSeconds;
      }
      frozenProgress = value;
    },
    hearse: () => ({ ...world.hearse }),
    delivery: () => {
      const target = world.graves.find(
        (grave) => grave.id === world.delivery.targetGraveId,
      );
      const zone = pickupZone(map);
      return {
        coffin: world.delivery.coffin,
        targetGraveId: world.delivery.targetGraveId,
        target: target === undefined ? null : { x: target.x, z: target.z },
        pickup: { x: zone.x, z: zone.z },
        deliveries: world.delivery.deliveries,
      };
    },
    timeLeft: () => world.round.timeLeft,
    holdLogic: (hold) => {
      logicHeld = hold;
    },
    screenPoint: (x, z) => {
      game.camera.updateMatrixWorld();
      goalPoint.set(x, 0.5, z).project(game.camera);
      // A place behind the camera comes out mirrored from the projection: flip it back.
      const sign = goalPoint.z > 1 ? -1 : 1;
      return {
        x: (sign * goalPoint.x * window.innerWidth) / 2,
        y: (-sign * goalPoint.y * window.innerHeight) / 2,
      };
    },
    graves: () => world.graves.map((grave) => ({ ...grave })),
    lastBump: () => (lastBump === null ? null : { ...lastBump }),
    placeHearse: (x, z, heading, speed) => {
      world = { ...world, hearse: { x, z, heading, speed } };
      previousHearse = world.hearse;
      accumulator = 0;
      game.snap(world.hearse);
    },
    advance: (seconds, vector) => {
      // Fixed logic steps, so that the result does not depend on the frame rate.
      const steps = Math.round(seconds / CONFIG.logicStepSeconds);
      for (let i = 0; i < steps; i += 1) {
        previousHearse = world.hearse;
        world = stepWorld(
          world,
          vector ?? { x: 0, y: 0 },
          CONFIG.logicStepSeconds,
          rng,
        );
        showEvents(world);
      }
      return { ...world.hearse };
    },
    zombies: () => world.zombies.map((zombie) => ({ ...zombie })),
    gameLoaded: () => gameLoaded,
    drawCalls: () => lastDrawCalls,
    score: () => world.score,
    placeZombieAhead: () => {
      const { x, z, heading } = world.hearse;
      const ahead = {
        x: x + Math.sin(heading) * 4,
        z: z + Math.cos(heading) * 4,
      };
      world = {
        ...world,
        zombies: [
          ...world.zombies,
          {
            id: world.nextId,
            ...ahead,
            // It faces the hearse.
            heading: heading + Math.PI,
            speed: waveParams(0).speed,
            state: "walking",
            side: 0,
            goalX: ahead.x,
            goalZ: ahead.z,
            goalLeft: 0,
          },
        ],
        nextId: world.nextId + 1,
      };
    },
    zombiesInView: () => {
      game.camera.updateMatrixWorld();
      const point = new Vector3();
      return world.zombies.filter((zombie) => {
        point.set(zombie.x, 0.8, zombie.z).project(game.camera);
        return (
          Math.abs(point.x) <= 0.95 && Math.abs(point.y) <= 0.95 && point.z < 1
        );
      }).length;
    },
  };
}

let lastFrame: number | null = null;

/** Shake the camera, except for players who ask for less motion. */
function shake(amplitude: number, seconds: number): void {
  if (!reducedMotion.matches) {
    game.shake(amplitude, seconds);
  }
}

/** Show the score, the time and the coffin in the HUD. */
function showHud(current: World): void {
  screens.setScore(current.score);
  screens.setTimeLeft(current.round.timeLeft);
  screens.setCoffin(current.delivery.coffin);
}

const goalPoint = new Vector3();

/** Turn the HUD edge arrow to the goal: the chapel without a coffin, the dug grave with one. */
function showGoal(current: World): void {
  const goal: Goal =
    current.delivery.coffin === "atChapel" ? "chapel" : "grave";
  const target = current.graves.find(
    (grave) => grave.id === current.delivery.targetGraveId,
  );
  const place = goal === "chapel" ? pickupZone(map) : target;
  if (place === undefined) {
    screens.setGoal(goal, null);
    return;
  }
  game.camera.updateMatrixWorld();
  goalPoint.set(place.x, 0.5, place.z).project(game.camera);
  const behind = goalPoint.z > 1;
  const goalNdc = { x: goalPoint.x, y: goalPoint.y };
  // The arrow points from the hearse to the goal.
  goalPoint.set(current.hearse.x, 0.8, current.hearse.z).project(game.camera);
  screens.setGoal(
    goal,
    edgeArrow(
      goalNdc,
      { x: goalPoint.x, y: goalPoint.y },
      behind,
      window.innerWidth,
      window.innerHeight,
      EDGE_MARGIN,
      EDGE_TOP,
    ),
  );
}

/** Start the effects for the events of one logic step: pop, bump, grave break, delivery, end. */
function showEvents(current: World): void {
  for (const event of current.events) {
    if (event.type === "zombieHit") {
      const zombie = current.zombies.find((item) => item.id === event.id);
      if (zombie !== undefined) {
        game.pop(zombie);
      }
      shake(CONFIG.hit.shake.amplitude, CONFIG.hit.shake.seconds);
    } else if (event.type === "bump") {
      bumpCount += 1;
      lastBump = {
        x: event.x,
        z: event.z,
        impact: event.impact,
        count: bumpCount,
      };
      const { amplitude, maxAmplitude, seconds } = CONFIG.collision.shake;
      shake(Math.min(maxAmplitude, (amplitude * event.impact) / 10), seconds);
      game.puff(event.x, event.z);
    } else if (event.type === "graveBroken") {
      game.breakGrave(event.id, event.x, event.z);
      shake(CONFIG.graveHit.shake.amplitude, CONFIG.graveHit.shake.seconds);
    } else if (event.type === "coffinDelivered") {
      game.delivered(event.graveId);
    } else if (event.type === "waveStarted") {
      screens.showWave(event.wave);
    } else if (event.type === "roundEnded") {
      screens.setResult(event.result);
      send("timeUp");
    }
  }
  showHud(current);
}

/** Run the logic in fixed steps and return the share of the next step that is left. */
function stepLogic(frameSeconds: number): number {
  if (logicHeld) {
    return 0;
  }
  const step = CONFIG.logicStepSeconds;
  accumulator += frameSeconds;
  // A very slow frame drops the extra time, so the loop cannot run away.
  accumulator = Math.min(accumulator, step * CONFIG.maxStepsPerFrame);
  while (accumulator >= step) {
    previousHearse = world.hearse;
    world = stepWorld(world, input.vector(), step, rng);
    showEvents(world);
    accumulator -= step;
  }
  return accumulator / step;
}

renderer.setAnimationLoop((time: number) => {
  const frameSeconds =
    lastFrame === null ? 0 : Math.max(0, (time - lastFrame) / 1000);
  lastFrame = time;
  if (state === "playing") {
    const alpha = stepLogic(frameSeconds);
    game.update(
      blendHearse(previousHearse, world.hearse, alpha),
      world.zombies,
      frameSeconds,
      world.delivery,
    );
    showGoal(world);
    draw(game.scene, game.camera);
    return;
  }
  if (state === "intro") {
    if (sceneLoaded) {
      const step = lastTime === null ? 0 : (time - lastTime) / 1000;
      lastTime = time;
      introElapsed += Math.min(Math.max(step, 0), CONFIG.introMaxStepSeconds);
      progress = frozenProgress ?? introProgress(introElapsed);
      if (progress >= 1) {
        send("introDone");
      }
    }
  } else {
    progress = 1;
  }
  intro.update(progress);
  draw(intro.scene, intro.camera);
});
