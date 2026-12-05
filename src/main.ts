import "./styles.css";
import { Vector3, WebGLRenderer, type Camera, type Scene } from "three";
import { CONFIG } from "./config";
import { blendHearse, type HearseState } from "./logic/hearse";
import { pickupZone } from "./logic/delivery";
import { createInput } from "./logic/input";
import { introProgress } from "./logic/intro";
import { createQualityController, firstLevel } from "./logic/quality";
import { createLoadTracker } from "./logic/loading";
import { buildMap } from "./logic/map";
import { createRandom } from "./logic/random";
import { initialState, next, type SessionEvent } from "./logic/session";
import { waveParams } from "./logic/waves";
import { createWorld, stepWorld, type World } from "./logic/world";
import { placeBox, type PowerUpType } from "./logic/powerups";
import { createGameScene } from "./render/game";
import { createIntroScene } from "./render/intro";
import { createQualityApplier } from "./render/quality";
import { browserDeps, createAudio, readStoredMuted } from "./audio/audio";
import { createMuteButton } from "./ui/muteButton";
import { createLoadingScreen } from "./ui/loadingScreen";
import { createDebugOverlay } from "./ui/debugOverlay";
import { createJoystick } from "./ui/joystick";
import { edgeArrow } from "./ui/edgeArrow";
import { createScreens, type Goal } from "./ui/screens";

/** The edge arrow stays this far (px) from the screen edge, and from the top (the HUD is there). */
const EDGE_MARGIN = 44;
const EDGE_TOP = 96;

const canvas = document.querySelector<HTMLCanvasElement>("#game");
const ui = document.querySelector<HTMLElement>("#ui");
const loadingRoot = document.querySelector<HTMLElement>("#loading");
if (!canvas || !ui || !loadingRoot) {
  throw new Error("Page host elements are missing.");
}

/** The loading screen: models, fonts and music. The intro starts when the models are in. */
const loadingScreen = createLoadingScreen(loadingRoot);
const loadTracker = createLoadTracker(CONFIG.loading.weights, ["models"]);
function showLoading(): void {
  loadingScreen.setProgress(loadTracker.progress());
  if (loadTracker.ready() && loadingScreen.visible()) {
    loadingScreen.hide();
  }
}
window.setTimeout(() => {
  // A slow font or music file does not hold the player after the models are in.
  loadTracker.stopWaiting();
  showLoading();
}, CONFIG.loading.optionalWaitSeconds * 1000);
/** Part of the load is done. The name is a key of `CONFIG.loading.weights`. */
function loadStep(name: string, fraction: number): void {
  loadTracker.set(name, fraction);
  showLoading();
}
// The safe-area insets in px (the notch and the home bar), read from a probe element.
const safeProbe = document.createElement("div");
safeProbe.className = "safe-probe";
document.body.append(safeProbe);
function safeInsets(): { top: number; side: number; bottom: number } {
  const style = getComputedStyle(safeProbe);
  const px = (value: string): number => Number.parseFloat(value) || 0;
  return {
    top: px(style.paddingTop),
    side: Math.max(px(style.paddingLeft), px(style.paddingRight)),
    bottom: px(style.paddingBottom),
  };
}

const renderer = new WebGLRenderer({ canvas, antialias: true });
// `?test=1` draws at pixel ratio 1: software WebGL in CI is too slow at a higher ratio.
const testMode =
  new URLSearchParams(window.location.search).get("test") === "1";

/** Players who ask for less motion get no camera shake and fewer leaves. */
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const intro = createIntroScene();
const map = buildMap(CONFIG.map);
const game = createGameScene(
  renderer,
  map,
  (fraction) => {
    loadStep("models", fraction);
  },
  reducedMotion.matches,
);
reducedMotion.addEventListener("change", () => {
  game.setReducedMotion(reducedMotion.matches);
});
// The fonts of the screens: the bar waits for them for a short time.
void Promise.all([
  document.fonts.load('700 1em "Fraunces"'),
  document.fonts.load('700 1em "Nunito Sans"'),
])
  .catch(() => undefined)
  .then(() => {
    loadStep("fonts", 1);
  });
// Auto-quality (PRD D14): the pixel ratio, the shadows and the lights follow the frame rate.
const quality = createQualityController(
  firstLevel(navigator.hardwareConcurrency),
);
const qualityApplier = createQualityApplier(
  renderer,
  game.quality,
  testMode ? 1 : window.devicePixelRatio,
);
qualityApplier.apply(quality.level());
let gameLoaded = false;
game.loaded
  .then(() => {
    gameLoaded = true;
    loadStep("models", 1);
  })
  .catch((error: unknown) => {
    console.error("Cannot load the cemetery.", error);
    loadStep("models", 1);
  });
// Audio (PRD D12, D17): the first tap or key unlocks it. It never blocks the intro.
const audioDeps = browserDeps();
const audio = createAudio(audioDeps, readStoredMuted());
// The music file downloads while the loading screen shows. The first tap then starts it at once.
void audioDeps
  .preload((fraction) => {
    loadStep("music", fraction);
  })
  .then(() => {
    loadStep("music", 1);
  });
const unlockAudio = (): void => {
  audio.unlock();
};
window.addEventListener("pointerup", unlockAudio, {
  capture: true,
  once: true,
});
window.addEventListener("keydown", unlockAudio, { capture: true, once: true });
createMuteButton(document.body, audio.muted(), () => {
  // A tap on the button is a gesture too.
  audio.unlock();
  return audio.toggleMute();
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
    audio.setScreen(state);
  }
}
const screens = createScreens(ui, send);
screens.show(state);

// The intro clock starts when the models are in the scene.
let introElapsed = 0;
let lastTime: number | null = null;
let progress = 0;
let frozenProgress: number | null = null;
intro.loaded.catch((error: unknown) => {
  console.error("Cannot load the scene.", error);
});

const query = new URLSearchParams(window.location.search);
const debug = query.get("debug") === "1";
/** Draw calls and triangles of the last frame (shadow passes included). */
let lastDrawCalls = 0;
let lastTriangles = 0;
let drawnFrames = 0;
const overlay = debug ? createDebugOverlay(document.body) : null;
/** Test hook: the frame rate that the quality sampler sees, or null for the real one. */
let simulatedFps: number | null = null;
let lastSampleTime: number | null = null;
/** The frame rate that the debug overlay shows: frames counted over about 0.5 s. */
let shownFps = 0;
let fpsFrames = 0;
let fpsSince: number | null = null;

function draw(target: Scene, camera: Camera, nowSeconds: number): void {
  renderer.render(target, camera);
  lastDrawCalls = renderer.info.render.calls;
  lastTriangles = renderer.info.render.triangles;
  drawnFrames += 1;
  fpsFrames += 1;
  fpsSince ??= nowSeconds;
  if (nowSeconds - fpsSince >= 0.5) {
    shownFps = fpsFrames / (nowSeconds - fpsSince);
    fpsFrames = 0;
    fpsSince = nowSeconds;
  }
  overlay?.update(
    {
      fps: shownFps,
      level: quality.level(),
      drawCalls: lastDrawCalls,
      triangles: lastTriangles,
    },
    nowSeconds,
  );
}

/** Give the frame time to the auto-quality sampler. A new level shows from the next frame. */
function sampleQuality(time: number): void {
  const now = time / 1000;
  const previous = lastSampleTime;
  lastSampleTime = now;
  if (previous === null) {
    return;
  }
  const elapsed = now - previous;
  let changed = false;
  if (simulatedFps !== null) {
    // The sampler sees frames of 1 / fps over the real time that passed.
    const span = Math.max(elapsed, 0);
    const count = Math.max(1, Math.round(span * simulatedFps));
    for (let i = 1; i <= count; i += 1) {
      const change = quality.sample(
        1 / simulatedFps,
        previous + (span * i) / count,
      );
      changed ||= change !== null;
    }
  } else if (!testMode) {
    // Tests run in software WebGL, which is slow: they use `simulateFps` only.
    changed = quality.sample(elapsed, now) !== null;
  }
  if (changed) {
    qualityApplier.apply(quality.level());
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
    // "loading" shows until the loading screen is gone, so a test waits for it.
    state: () => (loadingScreen.visible() ? "loading" : state),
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
    audio: () => audio.info(),
    drawCalls: () => lastDrawCalls,
    triangles: () => lastTriangles,
    frames: () => drawnFrames,
    quality: () => quality.level(),
    simulateFps: (fps) => {
      simulatedFps = fps;
      // Count the time from now: a slow frame must not delay the first sample.
      lastSampleTime = performance.now() / 1000;
      quality.reset();
      if (fps !== null && fps > 0) {
        // Slow software WebGL can delay frames: fill the window now, so the first
        // decision does not wait for a late frame.
        const count = Math.max(
          1,
          Math.ceil(CONFIG.quality.windowSeconds * fps),
        );
        let changed = false;
        for (let i = 0; i < count; i += 1) {
          changed ||= quality.sample(1 / fps, lastSampleTime) !== null;
        }
        if (changed) {
          qualityApplier.apply(quality.level());
        }
      }
    },
    score: () => world.score,
    placeZombieAhead: () => {
      const { x, z, heading } = world.hearse;
      placeZombie(x + Math.sin(heading) * 4, z + Math.cos(heading) * 4);
    },
    placeZombieAt: placeZombie,
    inside: () => world.climb.inside,
    placeBoxAhead: (powerUp: PowerUpType) => {
      const { x, z, heading } = world.hearse;
      const ahead = CONFIG.powerUps.aheadDistance;
      world = {
        ...world,
        powerUps: placeBox(
          world.powerUps,
          x + Math.sin(heading) * ahead,
          z + Math.cos(heading) * ahead,
          powerUp,
        ),
      };
    },
    powerUp: () => {
      const active = world.powerUps.active;
      return active === null
        ? null
        : { type: active.type, secondsLeft: active.secondsLeft };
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

/** Test hook: add a walking zombie at a place. It faces the hearse. */
function placeZombie(x: number, z: number): void {
  world = {
    ...world,
    zombies: [
      ...world.zombies,
      {
        id: world.nextId,
        x,
        z,
        heading: Math.atan2(world.hearse.x - x, world.hearse.z - z),
        speed: waveParams(0).speed,
        state: "walking",
        side: 0,
        goalX: x,
        goalZ: z,
        goalLeft: 0,
      },
    ],
    nextId: world.nextId + 1,
  };
}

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
  screens.setInside(current.climb.inside);
  screens.setPowerUp(current.powerUps.active);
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
  const insets = safeInsets();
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
      EDGE_MARGIN + Math.max(insets.side, insets.bottom),
      EDGE_TOP + insets.top,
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
      audio.play("pop");
      // A hit shakes the camera. A flame does not: it pops a zombie each step.
      if (event.cause === "hearse") {
        shake(CONFIG.hit.shake.amplitude, CONFIG.hit.shake.seconds);
      }
    } else if (event.type === "boxTaken") {
      game.boxTaken(event.id);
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
      audio.play("thud");
    } else if (event.type === "graveBroken") {
      game.breakGrave(event.id, event.x, event.z);
      audio.play("crunch");
      shake(CONFIG.graveHit.shake.amplitude, CONFIG.graveHit.shake.seconds);
    } else if (event.type === "zombieClimbedIn") {
      game.climbIn(event.x, event.z);
      audio.play("climb");
    } else if (event.type === "zombieThrownOut") {
      game.throwOut(event.x, event.z, event.toX, event.toZ);
      shake(CONFIG.hit.shake.amplitude, CONFIG.hit.shake.seconds);
    } else if (event.type === "coffinLost") {
      shake(CONFIG.graveHit.shake.amplitude, CONFIG.graveHit.shake.seconds);
    } else if (event.type === "coffinDelivered") {
      game.delivered(event.graveId);
      audio.play("chime");
    } else if (event.type === "coffinLoaded") {
      audio.play("knock");
    } else if (event.type === "waveStarted") {
      screens.showWave(event.wave);
    } else {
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

function frame(time: number): void {
  sampleQuality(time);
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
      world.climb.inside,
      world.powerUps,
    );
    showGoal(world);
    draw(game.scene, game.camera, time / 1000);
    return;
  }
  if (state === "intro") {
    if (loadTracker.ready()) {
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
  intro.update(progress, state === "ended");
  draw(intro.scene, intro.camera, time / 1000);
}

/** Draw only while the page is visible. A hidden page runs no frames and no game clock. */
function syncLoop(): void {
  if (document.hidden) {
    renderer.setAnimationLoop(null);
    return;
  }
  // The first frame after a pause has no time step.
  lastFrame = null;
  lastTime = null;
  lastSampleTime = null;
  fpsSince = null;
  fpsFrames = 0;
  quality.reset();
  renderer.setAnimationLoop(frame);
}
document.addEventListener("visibilitychange", syncLoop);
syncLoop();
