import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import { waveAt, waveParams } from "./waves";

describe("waveAt", () => {
  it("is 0 for the first 10 s and then grows by 1 every 10 s", () => {
    expect(waveAt(0)).toBe(0);
    expect(waveAt(9.99)).toBe(0);
    expect(waveAt(10)).toBe(1);
    expect(waveAt(25)).toBe(2);
    expect(waveAt(59.9)).toBe(5);
  });

  it("is 0 for a negative time", () => {
    expect(waveAt(-3)).toBe(0);
  });
});

describe("waveParams", () => {
  it("gives the easy numbers for wave 0", () => {
    expect(waveParams(0)).toEqual({
      spawnInterval: 1.2,
      speed: 1.0,
      minAlive: 10,
      maxAlive: 14,
    });
  });

  it("makes each next wave faster, with a shorter interval and more zombies", () => {
    const one = waveParams(1);
    expect(one.spawnInterval).toBeCloseTo(1.2 * 0.85, 9);
    expect(one.speed).toBeCloseTo(1.15, 9);
    expect(one.maxAlive).toBe(18);
    expect(one.minAlive).toBe(10);
    const two = waveParams(2);
    expect(two.spawnInterval).toBeCloseTo(1.2 * 0.85 * 0.85, 9);
    expect(two.speed).toBeCloseTo(1.3, 9);
    expect(two.maxAlive).toBe(22);
  });

  it("never passes a cap, for any wave", () => {
    for (let wave = 0; wave < 200; wave += 1) {
      const params = waveParams(wave);
      expect(params.spawnInterval).toBeGreaterThanOrEqual(0.4);
      expect(params.speed).toBeLessThanOrEqual(2.2);
      expect(params.maxAlive).toBeLessThanOrEqual(30);
      expect(params.minAlive).toBeLessThanOrEqual(params.maxAlive);
    }
    expect(waveParams(200)).toEqual({
      spawnInterval: 0.4,
      speed: 2.2,
      minAlive: 10,
      maxAlive: 30,
    });
  });

  it("keeps the speed below the top speed of the hearse", () => {
    expect(CONFIG.waves.maxSpeed).toBeLessThan(CONFIG.hearse.maxSpeed);
  });

  it("is never easier than the wave before", () => {
    for (let wave = 1; wave < 60; wave += 1) {
      const before = waveParams(wave - 1);
      const now = waveParams(wave);
      expect(now.spawnInterval).toBeLessThanOrEqual(before.spawnInterval);
      expect(now.speed).toBeGreaterThanOrEqual(before.speed);
      expect(now.maxAlive).toBeGreaterThanOrEqual(before.maxAlive);
    }
  });

  it("treats a negative wave as wave 0", () => {
    expect(waveParams(-2)).toEqual(waveParams(0));
  });
});
