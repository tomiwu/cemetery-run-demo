import { describe, expect, it } from "vitest";
import { CONFIG } from "../config";
import { enterPlace, flyPlace, headBob, headPlace } from "./climb";

describe("enterPlace", () => {
  const from = { x: 0, z: 0 };
  const door = { x: 0, z: -3 };

  it("starts at the zombie on the ground", () => {
    const at = enterPlace(from, door, 0);
    expect(at).toEqual({ x: 0, y: 0, z: 0, scale: 1 });
  });

  it("jumps up on the way and gets small in the door", () => {
    const middle = enterPlace(from, door, 0.5);
    expect(middle.y).toBeGreaterThan(CONFIG.climb.enterArc * 0.9);
    const end = enterPlace(from, door, 1);
    expect(end.x).toBeCloseTo(door.x, 9);
    expect(end.z).toBeCloseTo(door.z, 9);
    expect(end.scale).toBeLessThan(0.3);
  });
});

describe("flyPlace", () => {
  it("goes from the door to the ground in an arc", () => {
    const from = { x: 0, z: 0 };
    const to = { x: 0, z: -3 };
    expect(flyPlace(from, to, 0).y).toBeGreaterThan(0.5);
    expect(flyPlace(from, to, 0.5).y).toBeGreaterThan(
      CONFIG.climb.flyArc * 0.9,
    );
    const end = flyPlace(from, to, 1);
    expect(end).toEqual({ x: 0, y: 0, z: -3 });
  });
});

describe("heads in the windows", () => {
  it("has three slots on both sides, in the rear half of the hearse", () => {
    for (let index = 0; index < 3; index += 1) {
      const left = headPlace(index, -1);
      const right = headPlace(index, 1);
      expect(left.x).toBe(-right.x);
      expect(left.z).toBeLessThan(0);
    }
  });

  it("bobs by a small amount", () => {
    for (let clock = 0; clock < 5; clock += 0.1) {
      const bob = headBob(clock, 1);
      expect(Math.abs(bob.lift)).toBeLessThanOrEqual(0.04);
      expect(Math.abs(bob.tilt)).toBeLessThanOrEqual(0.15);
    }
  });
});
