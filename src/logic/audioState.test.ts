import { describe, expect, it } from "vitest";
import {
  audioGain,
  createAudioState,
  musicVolume,
  serializeMuted,
  toggleMute,
  unlock,
} from "./audioState";

describe("audio state", () => {
  it("starts locked and not muted without a stored value", () => {
    expect(createAudioState(null)).toEqual({ phase: "locked", muted: false });
  });

  it("reads the stored muted flag", () => {
    expect(createAudioState("1").muted).toBe(true);
    expect(createAudioState("0").muted).toBe(false);
    expect(createAudioState("junk").muted).toBe(false);
  });

  it("the first gesture unlocks, and more gestures change nothing", () => {
    const once = unlock(createAudioState(null));
    expect(once.phase).toBe("unlocked");
    expect(unlock(once)).toBe(once);
  });

  it("unlock keeps the muted flag", () => {
    expect(unlock(createAudioState("1")).muted).toBe(true);
  });

  it("mute toggles and does not change the lock", () => {
    const locked = createAudioState(null);
    const muted = toggleMute(locked);
    expect(muted).toEqual({ phase: "locked", muted: true });
    expect(toggleMute(muted)).toEqual(locked);
    expect(toggleMute(unlock(locked)).phase).toBe("unlocked");
  });

  it("stores the muted flag as 1 or 0", () => {
    expect(serializeMuted(createAudioState("1"))).toBe("1");
    expect(serializeMuted(createAudioState(null))).toBe("0");
    expect(
      createAudioState(serializeMuted(toggleMute(createAudioState(null)))),
    ).toEqual({ phase: "locked", muted: true });
  });

  it("the music is quieter in the intro and on the end screen", () => {
    expect(musicVolume("intro")).toBe(0.25);
    expect(musicVolume("ended")).toBe(0.25);
    expect(musicVolume("ready")).toBe(0.45);
    expect(musicVolume("playing")).toBe(0.45);
  });

  it("the master gain is 0 when muted", () => {
    expect(audioGain(createAudioState("1"))).toBe(0);
    expect(audioGain(createAudioState(null))).toBe(1);
  });
});
