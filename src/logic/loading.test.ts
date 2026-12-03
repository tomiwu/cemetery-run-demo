import { describe, expect, it } from "vitest";
import { createLoadTracker } from "./loading";

const WEIGHTS = { models: 2, fonts: 1, music: 1 } as const;

describe("load tracker", () => {
  it("starts at zero and is not ready", () => {
    const tracker = createLoadTracker(WEIGHTS, ["models"]);
    expect(tracker.progress()).toBe(0);
    expect(tracker.ready()).toBe(false);
  });

  it("weights the items", () => {
    const tracker = createLoadTracker(WEIGHTS, ["models"]);
    tracker.set("models", 0.5);
    expect(tracker.progress()).toBeCloseTo(0.25);
    tracker.set("fonts", 1);
    expect(tracker.progress()).toBeCloseTo(0.5);
  });

  it("keeps a value inside 0..1 and never goes back", () => {
    const tracker = createLoadTracker(WEIGHTS, ["models"]);
    tracker.set("models", 3);
    expect(tracker.progress()).toBeCloseTo(0.5);
    tracker.set("models", 0.1);
    expect(tracker.progress()).toBeCloseTo(0.5);
    tracker.set("fonts", Number.NaN);
    expect(tracker.progress()).toBeCloseTo(0.5);
  });

  it("is ready when the required items are done and the others are done", () => {
    const tracker = createLoadTracker(WEIGHTS, ["models"]);
    tracker.set("models", 1);
    expect(tracker.ready()).toBe(false);
    tracker.set("fonts", 1);
    tracker.set("music", 1);
    expect(tracker.ready()).toBe(true);
    expect(tracker.progress()).toBe(1);
  });

  it("does not wait for the other items after `stopWaiting`", () => {
    const tracker = createLoadTracker(WEIGHTS, ["models"]);
    tracker.stopWaiting();
    expect(tracker.ready()).toBe(false);
    tracker.set("models", 1);
    expect(tracker.ready()).toBe(true);
    expect(tracker.progress()).toBe(1);
  });

  it("ignores an unknown item", () => {
    const tracker = createLoadTracker(WEIGHTS, ["models"]);
    tracker.set("other", 1);
    expect(tracker.progress()).toBe(0);
  });
});
