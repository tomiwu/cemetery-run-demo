import { CONFIG } from "../config";
import type { SessionState } from "./session";

/**
 * The audio state: locked until the first user gesture (a browser rule, mostly on iPhone
 * Safari), then unlocked. The muted flag is separate, and a player can change it at any time.
 */
export interface AudioState {
  phase: "locked" | "unlocked";
  muted: boolean;
}

/** The start state. `stored` is the saved value of the muted flag ("1", "0" or null). */
export function createAudioState(stored: string | null): AudioState {
  return { phase: "locked", muted: stored === "1" };
}

/** The first gesture unlocks. The same state comes back when it is unlocked already. */
export function unlock(state: AudioState): AudioState {
  return state.phase === "unlocked" ? state : { ...state, phase: "unlocked" };
}

export function toggleMute(state: AudioState): AudioState {
  return { ...state, muted: !state.muted };
}

/** The value to save for the muted flag. */
export function serializeMuted(state: AudioState): string {
  return state.muted ? "1" : "0";
}

/** The master gain: 0 when muted. */
export function audioGain(state: AudioState): number {
  return state.muted ? 0 : 1;
}

/** The music volume for a screen: lower in the intro and on the end screen. */
export function musicVolume(screen: SessionState): number {
  return screen === "intro" || screen === "ended"
    ? CONFIG.audio.quietMusicVolume
    : CONFIG.audio.musicVolume;
}
