import { afterEach, describe, expect, it, vi } from "vitest";
import { createAudio, readStoredMuted, type AudioDeps } from "./audio";

/** A param that records nothing and accepts every call. */
function fakeParam() {
  return {
    value: 0,
    setValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
  };
}

function fakeNode() {
  return {
    connect: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    gain: fakeParam(),
    frequency: fakeParam(),
    type: "",
    buffer: null as unknown,
    loop: false,
  };
}

function fakeContext(state: "running" | "suspended" = "suspended") {
  const nodes: ReturnType<typeof fakeNode>[] = [];
  const make = () => {
    const node = fakeNode();
    nodes.push(node);
    return node;
  };
  const ctx = {
    currentTime: 1,
    sampleRate: 1000,
    state,
    destination: {},
    resume: vi.fn(() => Promise.resolve()),
    createGain: make,
    createOscillator: make,
    createBiquadFilter: make,
    createBufferSource: make,
    createBuffer: () => ({ getChannelData: () => new Float32Array(500) }),
    decodeAudioData: vi.fn(() => Promise.resolve({})),
  };
  return { ctx, nodes };
}

function depsWith(
  context: ReturnType<typeof fakeContext> | null,
): AudioDeps & { fetchMusic: ReturnType<typeof vi.fn> } {
  return {
    createContext: () =>
      context === null ? null : (context.ctx as unknown as AudioContext),
    fetchMusic: vi.fn(() => Promise.resolve(new ArrayBuffer(8))),
    random: () => 0.5,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("audio without a device", () => {
  it("does not throw and does nothing when there is no context", () => {
    const deps = depsWith(null);
    const audio = createAudio(deps, null);
    expect(() => {
      audio.unlock();
      audio.setScreen("playing");
      audio.play("pop");
      audio.toggleMute();
    }).not.toThrow();
    expect(audio.info().hasContext).toBe(false);
    expect(audio.info().played).toBe(0);
    expect(deps.fetchMusic).not.toHaveBeenCalled();
  });

  it("does not throw when the context factory throws", () => {
    const audio = createAudio(
      {
        ...depsWith(null),
        createContext: () => {
          throw new Error("no device");
        },
      },
      null,
    );
    expect(() => {
      audio.unlock();
      audio.play("chime");
    }).not.toThrow();
    expect(audio.info().unlocked).toBe(true);
  });

  it("reads no stored flag without a window", () => {
    expect(readStoredMuted()).toBeNull();
  });
});

describe("audio with a context", () => {
  it("stays silent and makes no context before the first gesture", () => {
    const context = fakeContext();
    const audio = createAudio(depsWith(context), null);
    audio.play("pop");
    expect(audio.info()).toMatchObject({ unlocked: false, played: 0 });
    expect(context.nodes).toHaveLength(0);
  });

  it("the first gesture makes one context, resumes it and loads the music", async () => {
    const context = fakeContext();
    const deps = depsWith(context);
    const audio = createAudio(deps, null);
    audio.unlock();
    audio.unlock();
    expect(context.ctx.resume).toHaveBeenCalled();
    expect(deps.fetchMusic).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => {
      expect(audio.info().musicPlaying).toBe(true);
    });
    const looping = context.nodes.filter((node) => node.loop);
    expect(looping).toHaveLength(1);
    expect(looping[0]?.start).toHaveBeenCalled();
  });

  it("a music error is a warning, not a throw", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const deps = depsWith(fakeContext());
    deps.fetchMusic.mockRejectedValue(new Error("offline"));
    const audio = createAudio(deps, null);
    audio.unlock();
    await vi.waitFor(() => {
      expect(warn).toHaveBeenCalled();
    });
    expect(audio.info().musicPlaying).toBe(false);
  });

  it("plays every sound and counts them", () => {
    const audio = createAudio(depsWith(fakeContext("running")), null);
    audio.unlock();
    for (const name of [
      "pop",
      "chime",
      "knock",
      "climb",
      "crunch",
      "thud",
    ] as const) {
      audio.play(name);
    }
    expect(audio.info().played).toBe(6);
  });

  it("plays no sound while muted, and the flag starts from the stored value", () => {
    const audio = createAudio(depsWith(fakeContext()), "1");
    expect(audio.muted()).toBe(true);
    audio.unlock();
    audio.play("pop");
    expect(audio.info().played).toBe(0);
    expect(audio.toggleMute()).toBe(false);
    audio.play("pop");
    expect(audio.info().played).toBe(1);
  });

  it("the pop pitch changes by at most 8 % with the random value", () => {
    const starts: number[] = [];
    for (const value of [0, 1]) {
      const context = fakeContext();
      const audio = createAudio(
        { ...depsWith(context), random: () => value },
        null,
      );
      audio.unlock();
      audio.play("pop");
      const osc = context.nodes.find(
        (node) => node.frequency.setValueAtTime.mock.calls.length > 0,
      );
      starts.push(Number(osc?.frequency.setValueAtTime.mock.calls[0]?.[0]));
    }
    expect(starts[0]).toBeCloseTo(700 * 0.92);
    expect(starts[1]).toBeCloseTo(700 * 1.08);
  });

  it("the screen changes the music volume", () => {
    const context = fakeContext();
    const audio = createAudio(depsWith(context), null);
    audio.unlock();
    audio.setScreen("playing");
    const targets = context.nodes.flatMap((node) =>
      node.gain.setTargetAtTime.mock.calls.map((call) => call[0] as number),
    );
    expect(targets).toContain(0.45);
  });
});
