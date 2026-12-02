import { CONFIG } from "../config";

/** Render quality levels, best first (PRD D14). */
export type QualityLevel = "high" | "medium" | "low";

const ORDER: readonly QualityLevel[] = ["high", "medium", "low"];

export interface LevelSettings {
  /** Greatest pixel ratio. The used ratio is `min(devicePixelRatio, pixelRatioCap)`. */
  pixelRatioCap: number;
  /** Side of the shadow map in pixels. 0 means no shadows. */
  shadowMapSize: number;
  /** PCF shadows (soft filter in this three.js version), or none. */
  shadowType: "pcf" | "off";
  /** Distance in metres where the fog starts. */
  fogNear: number;
  /** Most real point lights. The other lights are switched off. */
  maxPointLights: number;
}

/** The settings of a level. */
export function levelSettings(level: QualityLevel): LevelSettings {
  return CONFIG.quality.levels[level];
}

/** The pixel ratio that a level uses on a screen with this device pixel ratio. */
export function pixelRatioFor(
  level: QualityLevel,
  devicePixelRatio: number,
): number {
  return Math.min(devicePixelRatio, levelSettings(level).pixelRatioCap);
}

/** The first level: `medium` on a device with few cores, else `high`. */
export function firstLevel(
  hardwareConcurrency: number | undefined,
): QualityLevel {
  return hardwareConcurrency !== undefined &&
    hardwareConcurrency <= CONFIG.quality.lowCoreCount
    ? "medium"
    : "high";
}

export interface QualityController {
  /**
   * Add one frame: its time in seconds and the time now in seconds (a clock that the caller
   * injects). It returns the new level when the level changes, else null.
   */
  sample: (frameSeconds: number, nowSeconds: number) => QualityLevel | null;
  level: () => QualityLevel;
  /** Average fps of the frames of the last window. 0 when there are no frames. */
  fps: () => number;
  /** Number of drops in this session. */
  drops: () => number;
  /** Forget the frames (the page was hidden). The level and the drop count stay. */
  reset: () => void;
}

/**
 * Frame time sampler with a rolling window. Rules (issue 11):
 * - down one level when the average fps is below `downFps` for the window;
 * - up one level when it is above `upFps` for `upSeconds`;
 * - at most one change in `minChangeSeconds`;
 * - never up after `maxDropsBeforeLock` drops (no flip-flop).
 */
export function createQualityController(
  start: QualityLevel,
): QualityController {
  const settings = CONFIG.quality;
  const times: number[] = [];
  let total = 0;
  let level = start;
  let drops = 0;
  let lastChange: number | null = null;
  /** The start of the time in which the average fps was above `upFps`. */
  let goodSince: number | null = null;

  const clear = (): void => {
    times.length = 0;
    total = 0;
    goodSince = null;
  };

  const average = (): number => (total > 0 ? times.length / total : 0);

  const change = (target: QualityLevel, now: number): QualityLevel => {
    level = target;
    lastChange = now;
    clear();
    return target;
  };

  return {
    sample(frameSeconds, nowSeconds) {
      if (!(frameSeconds > 0)) {
        return null;
      }
      times.push(frameSeconds);
      total += frameSeconds;
      // Drop the oldest frames while the rest still fills the window.
      for (;;) {
        const oldest = times[0];
        if (oldest === undefined || total - oldest < settings.windowSeconds) {
          break;
        }
        times.shift();
        total -= oldest;
      }
      if (total < settings.windowSeconds) {
        return null;
      }
      const fps = average();
      const index = ORDER.indexOf(level);
      const cooled =
        lastChange === null ||
        nowSeconds - lastChange >= settings.minChangeSeconds;
      if (fps > settings.upFps) {
        goodSince ??= nowSeconds - total;
      } else {
        goodSince = null;
      }
      const lower = ORDER[index + 1];
      if (fps < settings.downFps && lower !== undefined && cooled) {
        drops += 1;
        return change(lower, nowSeconds);
      }
      const higher = ORDER[index - 1];
      if (
        higher !== undefined &&
        cooled &&
        drops < settings.maxDropsBeforeLock &&
        goodSince !== null &&
        nowSeconds - goodSince >= settings.upSeconds
      ) {
        return change(higher, nowSeconds);
      }
      return null;
    },
    level: () => level,
    fps: average,
    drops: () => drops,
    reset: clear,
  };
}
