/** All player text lives here. */
export const STRINGS = {
  title: "Cemetery Run",
  /** The loading screen. */
  loading: "Lighting the candles",
  tapToSkip: "Tap to skip",
  tapToStart: "Tap to start",
  controlHint: "Drag anywhere to drive",
  score: "Score",
  /** The banner at the start of a wave. The number is the wave number as the player counts it. */
  wave: (number: number): string => `Wave ${String(number)}`,
  /** Screen reader texts of the HUD. */
  timeLeft: "Time left",
  coffinAtChapel: "Coffin at the chapel",
  coffinInHearse: "Coffin in the hearse",
  /** Screen reader text of the inside counter: how many of the slots hold a zombie. */
  zombiesInside: (inside: number, slots: number): string =>
    `Zombies in the hearse: ${String(inside)} of ${String(slots)}`,
  /** The power-up icon in the HUD: the name (shown and read aloud) and the time left (read aloud). */
  powerUpBoost: "Boost",
  powerUpFlame: "Flames",
  powerUpLeft: (name: string, seconds: number): string =>
    `${name}: ${String(seconds)} s left`,
  /** The mute button (its label says what a tap does). */
  mute: "Mute",
  unmute: "Unmute",
  goalChapel: "Go to the chapel",
  goalGrave: "Go to the dug grave",
  /** End screen. */
  endTitle: "Night is over",
  deliveries: "Deliveries",
  zombiesPopped: "Zombies popped",
  total: "Total",
  playAgain: "Play again",
  /** The debug overlay (`?debug=1`). Developers read it, players do not see it. */
  debugFps: "fps",
  debugLevel: "level",
  debugDrawCalls: "draw calls",
  debugTriangles: "triangles",
} as const;
