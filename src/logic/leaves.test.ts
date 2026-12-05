import { describe, expect, it } from "vitest";
import { createRandom } from "./random";
import { leafAt, leafCount, makeLeaves, type LeafArea } from "./leaves";

const AREA: LeafArea = { size: 20, height: 6 };

describe("leaf count", () => {
  it("is the normal count, or fewer for reduced motion", () => {
    expect(leafCount(false, { max: 60, count: 40, reducedCount: 12 })).toBe(40);
    expect(leafCount(true, { max: 60, count: 40, reducedCount: 12 })).toBe(12);
  });

  it("never goes over the maximum or below zero", () => {
    expect(leafCount(false, { max: 60, count: 90, reducedCount: 12 })).toBe(60);
    expect(leafCount(true, { max: 60, count: 40, reducedCount: -3 })).toBe(0);
  });
});

describe("leaf motion", () => {
  const leaves = makeLeaves(60, createRandom(7));

  it("makes the same leaves for the same seed", () => {
    expect(makeLeaves(60, createRandom(7))).toEqual(leaves);
    expect(makeLeaves(60, createRandom(8))).not.toEqual(leaves);
  });

  it("keeps each leaf inside the box around the centre at all times", () => {
    const centre = { x: 12, z: -30 };
    for (const leaf of leaves) {
      for (let t = 0; t < 400; t += 7.3) {
        const p = leafAt(leaf, t, centre, AREA);
        expect(Math.abs(p.x - centre.x)).toBeLessThanOrEqual(AREA.size / 2);
        expect(Math.abs(p.z - centre.z)).toBeLessThanOrEqual(AREA.size / 2);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(AREA.height);
      }
    }
  });

  it("moves slowly: under 1.5 m/s", () => {
    const centre = { x: 0, z: 0 };
    for (const leaf of leaves) {
      const a = leafAt(leaf, 10, centre, AREA);
      const b = leafAt(leaf, 10.1, centre, AREA);
      const wrapped =
        Math.abs(a.y - b.y) > AREA.height / 2 ||
        Math.abs(a.x - b.x) > AREA.size / 2 ||
        Math.abs(a.z - b.z) > AREA.size / 2;
      if (!wrapped) {
        const speed = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) / 0.1;
        expect(speed).toBeLessThan(1.5);
      }
    }
  });

  it("is a function of the time only", () => {
    const centre = { x: 3, z: 4 };
    const leaf = leaves[0];
    if (leaf === undefined) {
      throw new Error("No leaf.");
    }
    expect(leafAt(leaf, 12.5, centre, AREA)).toEqual(
      leafAt(leaf, 12.5, centre, AREA),
    );
  });
});
