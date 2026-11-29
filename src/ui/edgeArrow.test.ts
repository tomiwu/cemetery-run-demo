import { describe, expect, it } from "vitest";
import { edgeArrow } from "./edgeArrow";

const CENTRE = { x: 0, y: 0 };
const W = 400;
const H = 800;

describe("edgeArrow", () => {
  it("is null for a goal on the screen", () => {
    expect(edgeArrow({ x: 0, y: 0 }, CENTRE, false, W, H, 40, 80)).toBeNull();
    expect(
      edgeArrow({ x: 0.5, y: -0.5 }, CENTRE, false, W, H, 40, 80),
    ).toBeNull();
  });

  it("points up from the top edge for a goal above the screen", () => {
    const arrow = edgeArrow({ x: 0, y: 3 }, CENTRE, false, W, H, 40, 80);
    expect(arrow?.angle).toBeCloseTo(0, 9);
    expect(arrow?.x).toBeCloseTo(0, 9);
    expect(arrow?.y).toBeCloseTo(-(H / 2 - 80), 9);
  });

  it("points right from the right edge for a goal on the right", () => {
    const arrow = edgeArrow({ x: 4, y: 0 }, CENTRE, false, W, H, 40, 80);
    expect(arrow?.angle).toBeCloseTo(Math.PI / 2, 9);
    expect(arrow?.x).toBeCloseTo(W / 2 - 40, 9);
    expect(arrow?.y).toBeCloseTo(0, 9);
  });

  it("points down and left for a goal below left", () => {
    const arrow = edgeArrow({ x: -2, y: -5 }, CENTRE, false, W, H, 40, 80);
    // Clockwise from up, past 180 degrees: a negative angle between -PI and -PI / 2.
    expect(arrow?.angle).toBeGreaterThan(-Math.PI);
    expect(arrow?.angle).toBeLessThan(-Math.PI / 2);
    expect(arrow?.x).toBeLessThan(0);
    expect(arrow?.y).toBeGreaterThan(0);
  });

  it("stays inside the safe area", () => {
    for (const [x, y] of [
      [9, 9],
      [-9, 9],
      [9, -9],
      [-9, -9],
      [1.2, 0.1],
    ] as const) {
      const arrow = edgeArrow({ x, y }, CENTRE, false, W, H, 40, 80);
      expect(Math.abs(arrow?.x ?? 0)).toBeLessThanOrEqual(W / 2 - 40 + 1e-9);
      expect(arrow?.y ?? 0).toBeGreaterThanOrEqual(-(H / 2 - 80) - 1e-9);
      expect(arrow?.y ?? 0).toBeLessThanOrEqual(H / 2 - 40 + 1e-9);
    }
  });

  it("flips a goal behind the camera", () => {
    // Behind and projected up: the goal is really below.
    const arrow = edgeArrow({ x: 0, y: 0.5 }, CENTRE, true, W, H, 40, 80);
    expect(Math.abs(arrow?.angle ?? 0)).toBeCloseTo(Math.PI, 9);
    expect(arrow?.y ?? 0).toBeGreaterThan(0);
  });

  it("points down for a goal straight behind", () => {
    const arrow = edgeArrow({ x: 0, y: 0 }, CENTRE, true, W, H, 40, 80);
    expect(arrow?.angle).toBeCloseTo(Math.PI, 9);
  });

  it("points from the player, not from the middle of the screen", () => {
    // The player is left of the middle. A goal straight above the player is straight above.
    const origin = { x: -0.5, y: -0.2 };
    const arrow = edgeArrow({ x: -0.5, y: 4 }, origin, false, W, H, 40, 80);
    expect(arrow?.angle).toBeCloseTo(0, 9);
    expect(arrow?.x).toBeCloseTo(-100, 9);
    expect(arrow?.y).toBeCloseTo(-(H / 2 - 80), 9);
  });

  it("starts at the middle when the player is not in the safe area", () => {
    const arrow = edgeArrow(
      { x: 1, y: 5 },
      { x: 3, y: 0 },
      false,
      W,
      H,
      40,
      80,
    );
    expect(arrow?.x).toBeGreaterThan(0);
    expect(arrow?.y).toBeCloseTo(-(H / 2 - 80), 9);
  });
});
