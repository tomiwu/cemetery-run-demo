interface Window {
  /** Test hook. Exists only when the URL has `?test=1`. */
  __game?: {
    /** The session state, or "loading" while the loading screen shows. */
    state: () => string;
    /** Progress of the intro, 0..1. It stays 0 until the scene is loaded. */
    introProgress: () => number;
    /** Hold the intro at a progress value (0..1), or release it with null. */
    freezeIntro: (progress: number | null) => void;
    /** Hearse state: position in metres, heading in radians, speed in m/s. */
    hearse: () => {
      x: number;
      z: number;
      heading: number;
      speed: number;
      /** Knock-back velocity of a hit in m/s. */
      knock?: { x: number; z: number } | undefined;
    };
    /** Put the hearse at a place with a heading (radians) and a speed (m/s). No frame runs in between. */
    placeHearse: (x: number, z: number, heading: number, speed: number) => void;
    /**
     * Run the game logic for `seconds` of game time in fixed steps (1/60 s), with a joystick
     * vector (screen up is y = -1). The result does not depend on the frame rate. It returns the hearse.
     */
    advance: (
      seconds: number,
      input?: { x: number; y: number },
    ) => { x: number; z: number; heading: number; speed: number };
    /** The graves: id, place and state. */
    graves: () => {
      id: number;
      x: number;
      z: number;
      state: "standing" | "broken";
    }[];
    /** The last bump (wall, tree or soft grave) with its impact in m/s, or null. `count` counts all bumps. */
    lastBump: () => {
      x: number;
      z: number;
      impact: number;
      count: number;
    } | null;
    /** The zombie list: position, heading, speed and state of each zombie. */
    zombies: () => {
      id: number;
      x: number;
      z: number;
      heading: number;
      speed: number;
      state: "walking" | "popped";
    }[];
    /** The score: 5 for each delivery and 1 for each zombie popped. */
    score: () => number;
    /** The coffin delivery: coffin state, target grave (id and place), pickup zone centre, deliveries. */
    delivery: () => {
      coffin: "atChapel" | "inHearse";
      targetGraveId: number | null;
      target: { x: number; z: number } | null;
      pickup: { x: number; z: number };
      deliveries: number;
    };
    /**
     * Where a ground place is on the screen: pixels from the middle (x right, y down). A place
     * behind the camera is mirrored through the middle, like the HUD edge arrow does.
     */
    screenPoint: (x: number, z: number) => { x: number; y: number };
    /** Stop (true) or continue (false) the real-time logic. `advance` still runs. Frames still draw. */
    holdLogic: (hold: boolean) => void;
    /** Seconds left in the round. */
    timeLeft: () => number;
    /** Put a walking zombie 4 m in front of the hearse. */
    placeZombieAhead: () => void;
    /** Put a walking zombie at a place (x, z in metres). It faces the hearse. */
    placeZombieAt: (x: number, z: number) => void;
    /** Put a power-up box with a fixed power-up 4 m in front of the hearse. */
    placeBoxAhead: (powerUp: "boost" | "flame") => void;
    /** The active power-up and its seconds left, or null. */
    powerUp: () => { type: "boost" | "flame"; secondsLeft: number } | null;
    /** The number of zombies inside the hearse. */
    inside: () => number;
    /** True when the cemetery models are in the game scene. */
    gameLoaded: () => boolean;
    /** Draw calls of the last frame, shadow passes included. */
    drawCalls: () => number;
    /** Triangles of the last frame, shadow passes included. */
    triangles: () => number;
    /** Number of frames drawn since the page loaded. It stands still while the page is hidden. */
    frames: () => number;
    /** The auto-quality level now. */
    quality: () => "high" | "medium" | "low";
    /**
     * The quality sampler sees this frame rate instead of the real one (null: the real one).
     * In test mode the sampler sees nothing else.
     */
    simulateFps: (fps: number | null) => void;
    /** The audio: gesture unlock, muted flag, music state and the number of sounds played. */
    audio: () => {
      unlocked: boolean;
      muted: boolean;
      hasContext: boolean;
      musicPlaying: boolean;
      played: number;
    };
    /** Number of zombies inside the camera frame. */
    zombiesInView: () => number;
  };
}
