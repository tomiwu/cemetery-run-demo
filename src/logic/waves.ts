import { CONFIG } from "../config";

/** The numbers of one wave (PRD section 3, "Waves"). */
export interface WaveParams {
  /** Seconds between two spawns. */
  spawnInterval: number;
  /** Walk speed of a new zombie in m/s. */
  speed: number;
  /** Fewer zombies than this walk: spawn at once. */
  minAlive: number;
  /** No timed spawn when this many zombies walk. */
  maxAlive: number;
}

/** The wave at a time in seconds. Wave 0 is the easy start. */
export function waveAt(elapsed: number): number {
  return Math.max(0, Math.floor(elapsed / CONFIG.waves.seconds));
}

/** The numbers of a wave. Each wave is faster. The caps keep every wave possible. */
export function waveParams(wave: number): WaveParams {
  const config = CONFIG.waves;
  const n = Math.max(0, Math.floor(wave));
  return {
    spawnInterval: Math.max(
      config.minInterval,
      config.first.interval * config.intervalFactor ** n,
    ),
    speed: Math.min(config.maxSpeed, config.first.speed + config.speedStep * n),
    minAlive: config.first.minAlive,
    maxAlive: Math.min(
      config.maxAliveCap,
      config.first.maxAlive + config.maxAliveStep * n,
    ),
  };
}
