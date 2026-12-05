/** All tunable gameplay numbers live here. */
export const CONFIG = {
  /** The round (PRD D4, D21): it ends when the time is up. There is no other end. */
  round: { seconds: 60 },
  /**
   * The coffin delivery loop (PRD D21, section 3). The pickup zone is a circle in front of the
   * chapel door. A grave zone is a circle around the target grave.
   */
  delivery: {
    /** Radius in metres of the pickup zone, and of the grave zone. */
    pickupRadius: 3,
    graveRadius: 2.5,
    /** The hearse must stay in the zone this long (s) under `maxSpeed` to load or deliver. */
    pickupSeconds: 0.5,
    deliverSeconds: 0.8,
    /** The hearse must be slower than this (m/s) in a zone. */
    maxSpeed: 3,
    /** A target grave is at least this far (m) from the chapel door. */
    minChapelDistance: 20,
    /** Score for each delivery. */
    points: 5,
    /** The centre of the pickup zone is this far (m) in front of the chapel door. */
    pickupFromDoor: 4.6,
    /** The delivery effect (src/render/delivery.ts): the coffin lowers, then earth fills the pit. */
    lowerSeconds: 0.6,
    fillSeconds: 0.5,
    /** The arrow above the target grave: height, bob height (m) and bob speed (rad/s). */
    arrow: { height: 3, bob: 0.25, bobSpeed: 2.2 },
  },
  /**
   * Zombies climb into a slow hearse (PRD D21, section 3). A walking zombie within `radius` m of
   * the hearse for `seconds`, while the hearse is slower than `maxSpeed` m/s, climbs in. Each
   * zombie inside lowers the top speed by `topSpeedLossEach` (a share). At `loseCoffinAt` inside the
   * coffin is lost and `coffinPenalty` points go. Shake off: `shakeSpeed` m/s for `shakeSeconds`
   * in a row, or a wall or tree hit with an impact of `shakeImpact` m/s, throws one zombie out.
   */
  climb: {
    maxSpeed: 2.5,
    radius: 2.4,
    seconds: 0.6,
    topSpeedLossEach: 0.08,
    loseCoffinAt: 3,
    coffinPenalty: 3,
    shakeSpeed: 8,
    shakeSeconds: 1.5,
    shakeImpact: 5,
    /** Zombies that jump out of a lost coffin land this far (m) from the hearse middle. */
    jumpOutRadius: 3.2,
    /** The rear door is this far (m) behind the hearse middle. */
    rearDoor: 2.7,
    /** A thrown zombie lands this far (m) behind the rear door. */
    throwDistance: 3,
    /** Draw: seconds of the climb-in slide, and of the flight of a thrown zombie. */
    enterSeconds: 0.4,
    flySeconds: 0.5,
    /** Draw: height in metres of the jump arc of a climbing zombie and of a thrown zombie. */
    enterArc: 1.1,
    flyArc: 1.8,
  },
  /**
   * Mystery power-up boxes (PRD D20, section 3). `boxCount` boxes stand on roads and open grass.
   * A taken box comes back after `respawnSeconds`. One power-up is active at a time.
   */
  powerUps: {
    boxCount: 3,
    respawnSeconds: 8,
    /** Radius in metres of the pick-up circle of a box. */
    boxRadius: 0.8,
    /** A box stands at least this far (m) from the hearse start, and from the hearse at a respawn. */
    startClearance: 6,
    /** A box stands at least this far (m) from an obstacle and a grave. */
    obstacleClearance: 1,
    /** A box stands at least this far (m) from another box. */
    boxSpacing: 3,
    /** Test hook: `placeBoxAhead` puts a box this far (m) in front of the hearse. */
    aheadDistance: 4,
    /**
     * Boost: the top speed and the turn rate are multiplied. `driftGrip` (0..1) is the share of the
     * turn that the velocity follows: the rest of the old direction stays as a short slide.
     */
    boost: { seconds: 5, topSpeedFactor: 1.4, turnFactor: 1.5, driftGrip: 0.6 },
    /**
     * Flamethrower: each walking zombie in the cone pops. The cone starts `muzzle` m in front of
     * the hearse middle (the nose), is `range` m long and `halfAngleDeg` wide to each side.
     */
    flame: { seconds: 4, range: 5, halfAngleDeg: 25, muzzle: 2.7 },
    /** Draw: the box is a cube of `size` m. It floats, bobs and turns. */
    draw: {
      size: 1.1,
      floatHeight: 1.1,
      bobHeight: 0.15,
      bobSpeed: 2.4,
      turnSpeed: 1.2,
      /** Sparkles of a taken box: pieces for each burst, flight time (s) and bursts at once. */
      sparkles: 14,
      sparkleSeconds: 0.55,
      maxBursts: 4,
    },
  },
  /** Score values. */
  score: { pop: 1 },
  /**
   * Loading screen (issue 13). The weights set how much each part moves the bar. The models are
   * required. After the models are in, the page waits at most `optionalWaitSeconds` for the fonts
   * and the music.
   */
  loading: {
    weights: { models: 3, fonts: 1, music: 4 },
    optionalWaitSeconds: 4,
    pumpkinUrl: "assets/models/pumpkin-carved.glb",
  },
  /**
   * Slow dry leaves in the air around the hearse (look only). `max` is the hard limit. Players
   * who ask for less motion get `reducedCount`. The box follows the hearse.
   */
  leaves: {
    max: 60,
    count: 40,
    reducedCount: 12,
    seed: 211,
    area: { size: 24, height: 6 },
    /** Edge of a leaf in metres. */
    leafSize: 0.15,
    /** No leaf is closer than this to the camera (m). */
    minCameraDistance: 4,
    colors: ["#8A5A2E", "#A0652E", "#95602E"],
  },
  /** Length of the intro in seconds. */
  introSeconds: 6,
  /** Longest frame step in seconds that the intro clock counts. A slow frame cannot skip the intro. */
  introMaxStepSeconds: 0.1,
  /** Drag joystick. Values are in screen pixels. */
  joystick: {
    /** Drags shorter than this give no input. */
    deadZone: 10,
    /** A drag of this length or more gives full deflection. */
    fullDeflection: 70,
  },
  /** Hearse motion. */
  hearse: {
    /** Top speed in m/s. */
    maxSpeed: 10,
    /** Speed gain in m/s^2. */
    acceleration: 8,
    /** Speed loss in m/s^2 without input. */
    deceleration: 10,
    /** Greatest turn rate in rad/s. */
    turnRate: 3.5,
    /** Speed in m/s below which the turn rate is lower. */
    slowSpeed: 2,
    /** Share of the turn rate at speed 0 (0..1). */
    slowTurnShare: 0.6,
    /** Longest logic step in seconds. */
    maxStepSeconds: 0.05,
  },
  /**
   * Collision feel (PRD D22, docs/playtest/README.md). The hearse is two circles on the heading
   * axis. A first contact keeps the part of the speed along the obstacle and reverses the rest.
   */
  collision: {
    /** The two hearse circles: this far in front of and behind the middle, and their radius (m). */
    colliderOffset: 1.3,
    colliderRadius: 1.0,
    /** Share of the speed along the obstacle that a first contact keeps. */
    tangentKeep: 0.92,
    /** Restitution: the share of the speed into the obstacle that comes back. */
    restitution: { wall: 0.3, tree: 0.35, soft: 0 },
    /** Least rebound speed in m/s of a hard hit (an impact of `bumpMinImpact` or more). */
    minRebound: 1.5,
    /** The hearse leaves an obstacle by the overlap plus this distance in metres. */
    pushOutExtra: 0.02,
    /** The rebound (knock-back) loses this much speed in m/s^2. */
    knockDecay: 12,
    /** A gap in the contact that is shorter than this (s) does not end the contact. */
    contactGraceSeconds: 0.1,
    /** Speed loss per second of a scrape that points into the wall (see `scrapeLoss`). */
    scrapeDrag: 16,
    /** Contact longer than `seconds` under `speed` m/s: an extra push out of `push` metres. */
    unstick: { seconds: 0.25, speed: 1, push: 0.3 },
    /** An impact (speed into the obstacle, m/s) of at least this gives a bump event. */
    bumpMinImpact: 2,
    /** Camera shake of a wall or tree hit: metres for 10 m/s of impact, most metres, seconds. */
    shake: { amplitude: 0.04, maxAmplitude: 0.25, seconds: 0.15 },
    /** Dust puff of a bump: number of pieces. */
    puffPieces: 9,
  },
  /** Graves break under the hearse (PRD D19). */
  graveHit: {
    /** Least hearse speed in m/s that breaks a grave. Slower, the grave is a soft obstacle. */
    breakSpeed: 3,
    /** The hearse keeps this share of its speed for each grave that it breaks. */
    speedFactor: 0.75,
    /** Camera shake of a grave break: metres and seconds. */
    shake: { amplitude: 0.08, seconds: 0.1 },
    /** Stone pieces of one break: least and most. */
    stonePieces: { min: 6, max: 10 },
    /** Dust pieces of one break. */
    dustPieces: 8,
    /** Flight time of the pieces in seconds. */
    flightSeconds: 0.6,
    /** Breaks (and puffs) that can fly at the same time. */
    maxBursts: 6,
  },
  /**
   * The cemetery map. x goes right, z goes toward the camera (south). The gate is in the
   * south wall (z = length / 2), the chapel is at the north end (z = -length / 2).
   */
  map: {
    /** Seed of the random function that places graves, trees and stones. */
    seed: 5,
    /** Inside size of the walls in metres. */
    width: 60,
    length: 90,
    wallThickness: 0.4,
    /** Width of the gate opening in the south wall. */
    gateWidth: 6,
    roadWidth: 5,
    /** The loop road is a rectangle. These are the distances of its centre line from the middle. */
    loopHalfWidth: 22,
    loopHalfLength: 28,
    /** Distance from the gate to the hearse start, on the main road. */
    startFromGate: 8,
    /** The chapel. The door is on the south side. */
    chapel: { width: 6.6, depth: 8.5, plazaWidth: 16, plazaDepth: 6.5 },
    /** Number of candle slots, their distance from each other, and from the door. */
    candleSlots: { count: 5, spacing: 1.4, fromDoor: 1.4 },
    /** Grave rows in each of the two fields. */
    graves: {
      columns: 4,
      /** Between the graves of a row. With the jitter, the centres stay 5.0 m or more apart. */
      columnSpacing: 5.1,
      /** Centre of the first column from the main road centre line. */
      firstColumn: 3.4,
      rows: 9,
      /** Between two rows. With the jitter, the centres stay 5.5 m or more apart. */
      rowSpacing: 5.6,
      firstRow: -22.4,
      /** Largest random shift of a gravestone in metres. */
      jitter: 0.05,
      /** Share of the graves that have no stone. */
      gap: 0.08,
      /** Number of different gravestone models. */
      variants: 7,
      /** Radius of the grave circle in metres (a collision circle until it breaks). */
      radius: 0.6,
    },
    trees: { count: 13, radius: 1, variants: 3 },
    pumpkins: { count: 6 },
    lightposts: { radius: 0.25 },
    /** Zombie spawn points. `clearance` is the least distance to any obstacle. */
    spawns: { count: 16, clearance: 1.5, roadMargin: 1 },
  },
  /** No zombie spawns closer than this to the hearse, in metres. */
  spawnMinDistance: 6,
  /**
   * Waves (PRD D8, section 3). Wave 0 is the first `seconds`. Each next wave has a shorter
   * spawn interval, faster zombies and a higher maximum. The caps keep every wave possible:
   * the hearse (10 m/s) is always faster than the fastest zombie.
   */
  waves: {
    /** Length of a wave in seconds. */
    seconds: 10,
    /** The numbers of wave 0. */
    first: { interval: 1.2, speed: 1.0, minAlive: 10, maxAlive: 14 },
    /** Each next wave: the interval times this factor. */
    intervalFactor: 0.85,
    /** Each next wave: this much more speed (m/s) and this many more zombies at most. */
    speedStep: 0.15,
    maxAliveStep: 4,
    /** Caps: the shortest interval (s), the top speed (m/s) and the most zombies. */
    minInterval: 0.4,
    maxSpeed: 2.2,
    maxAliveCap: 30,
    /** The HUD banner "Wave N" shows for this many seconds at the start of each wave after 0. */
    bannerSeconds: 1.2,
  },
  /** Zombie spawn. */
  spawn: {
    /** Seed of the random function for the spawn points. */
    seed: 11,
  },
  zombie: {
    /** Collision circle radius in metres. */
    radius: 0.35,
    /** A zombie this close (m) to the hearse walks toward it. Others wander. */
    chaseRadius: 14,
    /** A wandering zombie picks a new random point after this many seconds (least, most). */
    wanderSeconds: { min: 3, max: 6 },
    /** A wander point is this far (m) from the zombie (least, most). */
    wanderDistance: { min: 4, max: 10 },
    /** A wander point is at least this far (m) inside the walls. */
    wanderWallMargin: 2,
    /** A wandering zombie that is this close (m) to its point picks a new one. */
    wanderArrive: 0.6,
    /** A new zombie keeps this distance (m) to the other zombies when a free spawn point exists. */
    spawnSpacing: 1,
    /** Longest logic step in seconds. */
    maxStepSeconds: 0.1,
    /** Height of the drawn zombie in metres. */
    height: 1.6,
    /**
     * The area that the chase camera sees: from `near` to `far` metres ahead (north) of the
     * hearse and up to `halfWidth` metres to each side. `share` of the spawns and of the wander
     * points are in this band.
     */
    view: { near: 8, far: 24, halfWidth: 10, share: 0.7 },
    /** A wander point is not closer than this (m) to the hearse on the camera side. */
    behindClear: 4,
    /** A chasing zombie stops this far (m) outside the hearse hull. */
    hullGap: 0.3,
  },
  /** The hearse hits zombies (PRD section 3). */
  hit: {
    /** Least hearse speed in m/s for a hit. Slower, and a zombie is pushed aside. */
    minSpeed: 3,
    /** Radius in metres of the zombie circle for the hit test. */
    zombieRadius: 0.5,
    /** The hearse keeps this share of its speed for each zombie that it hits. */
    speedFactor: 0.95,
    /** Camera shake on a hit: height in metres and time in seconds. */
    shake: { amplitude: 0.04, seconds: 0.08 },
  },
  /** The pop effect (src/render/pop.ts). */
  pop: {
    /** The zombie squashes for this time in seconds, then it disappears. */
    squashSeconds: 0.1,
    /** Flight time of the leaves and dust pieces in seconds. */
    burstSeconds: 0.7,
    /** Number of pieces in one burst: least and most. */
    pieces: { min: 28, max: 40 },
    /** Bursts that can fly at the same time. The pool has this many times the most pieces. */
    maxBursts: 8,
  },
  /** Fixed logic step in seconds (60 steps per second). */
  logicStepSeconds: 1 / 60,
  /** Most logic steps in one frame. A very slow frame drops the rest of the time. */
  maxStepsPerFrame: 5,
  /** Chase camera. */
  camera: {
    /** Offset from the hearse in metres (about 40 degrees down). The world direction is fixed. */
    offset: { x: 4.5, y: 8.5, z: 8.5 },
    /** The camera looks at a point this far in front of the hearse (north), so the sky shows. */
    lookAhead: 6,
    /** Follow speed. A higher value follows closer (1/s). */
    follow: 5,
    /** Smallest vertical view angle in degrees, and the narrowest side view angle. */
    fov: 50,
    wideFov: 62,
    maxFov: 85,
    /** Trees and lamp posts between the camera and the hearse fade to this opacity. */
    /** The camera stays this far outside the inner face of the walls (metres). */
    wallMargin: 1,
    occlusionOpacity: 0.3,
    /** Fade speed in opacity per second. */
    occlusionFadePerSecond: 6,
    /** Extra distance in metres around a prop that counts as in the way. */
    occlusionMargin: 0.6,
    /**
     * Wide screens (landscape): from this aspect ratio on, the camera is `landscapeLift` metres
     * higher, so the hearse and the road ahead stay in the lower, shorter view.
     */
    landscapeAspect: 1.2,
    landscapeLift: 2.2,
    /** Wide screens look this much further ahead (m), so the wall, the trees and the sky show. */
    landscapeLookExtra: 1.5,
  },
  /** Auto-quality (PRD D14, issue 11). Times are in seconds, fps in frames per second. */
  quality: {
    /** The first level is `medium` when the device reports this many cores or fewer. */
    lowCoreCount: 4,
    /** The frame times of this many seconds make the average fps. */
    windowSeconds: 2,
    /** Go down one level when the average fps stays below this for `windowSeconds`. */
    downFps: 50,
    /** Go up one level when the average fps stays above this for `upSeconds`. */
    upFps: 58,
    upSeconds: 8,
    /** At most one change in this time. */
    minChangeSeconds: 3,
    /** After this many drops in one session, the level never goes up again. */
    maxDropsBeforeLock: 2,
    /** The settings of each level. */
    levels: {
      high: {
        pixelRatioCap: 2,
        shadowMapSize: 1024,
        shadowType: "pcf",
        fogNear: 38,
        maxPointLights: 8,
      },
      medium: {
        pixelRatioCap: 1.5,
        shadowMapSize: 512,
        shadowType: "pcf",
        fogNear: 38,
        maxPointLights: 8,
      },
      low: {
        pixelRatioCap: 1,
        shadowMapSize: 0,
        shadowType: "off",
        fogNear: 24,
        maxPointLights: 2,
      },
    },
  },
  /**
   * Audio (PRD D12, D17). Volumes are shares of full scale. Sounds are made in code with Web Audio.
   * Times are in seconds, pitches in Hz. `pitchSpread` is the random pitch change of a pop (+-8 %).
   */
  audio: {
    musicUrl: "assets/audio/void_estate_haunted_arcade.mp3",
    storageKey: "cemetery-run-demo:muted",
    musicVolume: 0.45,
    quietMusicVolume: 0.25,
    /** Seconds to fade the music to a new volume. */
    fadeSeconds: 0.4,
    /** Volume of the sound effects. */
    effectsVolume: 0.8,
    pop: {
      fromHz: 700,
      toHz: 120,
      dropSeconds: 0.12,
      noiseSeconds: 0.04,
      noiseHz: 1800,
      noiseGain: 0.5,
      totalSeconds: 0.18,
      pitchSpread: 0.08,
    },
    /** A soft warm two-note chime. */
    chime: { notes: [523.25, 659.25], noteSeconds: 0.25, totalSeconds: 0.5 },
    /** A low wooden knock. */
    knock: { fromHz: 200, toHz: 90, totalSeconds: 0.15 },
    /** A cartoon boing and a muffled groan. */
    climb: {
      boingFromHz: 220,
      boingToHz: 520,
      groanHz: 110,
      groanFilterHz: 400,
      totalSeconds: 0.3,
    },
    /** A stone crunch (grave break) and a soft thud (wall bump). */
    crunch: { filterHz: 2600, totalSeconds: 0.18 },
    thud: { fromHz: 120, toHz: 55, filterHz: 500, totalSeconds: 0.16 },
  },
} as const;
