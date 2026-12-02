import { describe, expect, it } from "vitest";
import { debugText } from "./debugOverlay";

describe("debugText", () => {
  it("shows fps, level, draw calls and triangles", () => {
    const text = debugText({
      fps: 59.6,
      level: "medium",
      drawCalls: 87,
      triangles: 120_345,
    });
    expect(text).toBe(
      "fps: 60\nlevel: medium\ndraw calls: 87\ntriangles: 120345",
    );
  });
});
