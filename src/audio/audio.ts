import { CONFIG } from "../config";
import {
  audioGain,
  createAudioState,
  musicVolume,
  serializeMuted,
  toggleMute,
  unlock,
  type AudioState,
} from "../logic/audioState";
import type { SessionState } from "../logic/session";

/** The sounds that the game plays. They are all made in code. */
export type SoundName = "pop" | "chime" | "knock" | "climb" | "crunch" | "thud";

export interface Audio {
  /** Create or resume the audio context. Call it from a user gesture. The music loads after it. */
  unlock: () => void;
  /** Flip the muted flag. It returns the new value. */
  toggleMute: () => boolean;
  muted: () => boolean;
  /** Set the music volume for a screen (quieter in the intro and on the end screen). */
  setScreen: (screen: SessionState) => void;
  /** Play a sound. Nothing happens while the audio is locked or has no device. */
  play: (name: SoundName) => void;
  /** Test hook: what the audio does now. */
  info: () => {
    unlocked: boolean;
    muted: boolean;
    hasContext: boolean;
    musicPlaying: boolean;
    played: number;
  };
}

export interface AudioDeps {
  /** Make the context, or return null when the browser has none. */
  createContext: () => AudioContext | null;
  /** Fetch the music file. */
  fetchMusic: () => Promise<ArrayBuffer>;
  /** A random function from 0 to 1 (not the logic one: sounds do not change the game). */
  random: () => number;
}

/** The saved muted flag, or null when there is none or the storage is not usable. */
export function readStoredMuted(): string | null {
  try {
    return window.localStorage.getItem(CONFIG.audio.storageKey);
  } catch {
    return null;
  }
}

function saveMuted(state: AudioState): void {
  try {
    window.localStorage.setItem(CONFIG.audio.storageKey, serializeMuted(state));
  } catch {
    // A private window can refuse the storage. The flag then stays for this visit only.
  }
}

/** The dependencies of a real page, and a start of the music download for the loading screen. */
export interface BrowserDeps extends AudioDeps {
  /**
   * Start to download the music file now and report the share that is in (0..1). It never
   * rejects: a failed download is tried again when the music starts.
   */
  preload: (onProgress: (fraction: number) => void) => Promise<void>;
}

/** Read a response body, and report the share that has arrived when the size is known. */
async function readBody(
  response: Response,
  onProgress: (fraction: number) => void,
): Promise<ArrayBuffer> {
  const total = Number(response.headers.get("content-length"));
  if (response.body === null || !(total > 0)) {
    return response.arrayBuffer();
  }
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    parts.push(value);
    loaded += value.length;
    onProgress(Math.min(1, loaded / total));
  }
  const bytes = new Uint8Array(loaded);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes.buffer;
}

/** The dependencies of a real page. A browser without Web Audio gets no context. */
export function browserDeps(): BrowserDeps {
  let preloaded: ArrayBuffer | null = null;
  const download = async (
    onProgress: (fraction: number) => void,
  ): Promise<ArrayBuffer> => {
    const response = await fetch(
      `${import.meta.env.BASE_URL}${CONFIG.audio.musicUrl}`,
    );
    if (!response.ok) {
      throw new Error(`Music request failed: ${String(response.status)}`);
    }
    return readBody(response, onProgress);
  };
  return {
    preload: async (onProgress) => {
      try {
        preloaded = await download(onProgress);
      } catch (error) {
        console.warn("Cannot preload the music.", error);
      }
      onProgress(1);
    },
    createContext: () => {
      // Older iPhone Safari has only the prefixed name. A browser may have neither.
      const known = window as unknown as {
        AudioContext?: typeof AudioContext;
        webkitAudioContext?: typeof AudioContext;
      };
      const factory = known.AudioContext ?? known.webkitAudioContext;
      try {
        return factory === undefined ? null : new factory();
      } catch {
        return null;
      }
    },
    fetchMusic: async () => {
      if (preloaded !== null) {
        // Decoding detaches the buffer: give a copy.
        return preloaded.slice(0);
      }
      return download(() => undefined);
    },
    random: Math.random,
  };
}

/** Everything that a sound needs to be built. */
interface Kit {
  ctx: AudioContext;
  out: AudioNode;
  noise: AudioBuffer;
  random: () => number;
}

/** A sine (or other) tone with a pitch ramp and a fast fade. Total length is `seconds`. */
function tone(
  kit: Kit,
  type: OscillatorType,
  points: readonly (readonly [number, number])[],
  seconds: number,
  peak: number,
  start = 0,
  filterHz?: number,
): void {
  const { ctx } = kit;
  const t0 = ctx.currentTime + start;
  const osc = ctx.createOscillator();
  osc.type = type;
  const [first, ...rest] = points;
  if (first === undefined) {
    return;
  }
  osc.frequency.setValueAtTime(first[1], t0 + first[0]);
  for (const [at, hz] of rest) {
    osc.frequency.exponentialRampToValueAtTime(hz, t0 + at);
  }
  const gain = ctx.createGain();
  envelope(gain, t0, seconds, peak);
  if (filterHz === undefined) {
    osc.connect(gain);
  } else {
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = filterHz;
    osc.connect(filter);
    filter.connect(gain);
  }
  gain.connect(kit.out);
  osc.start(t0);
  osc.stop(t0 + seconds + 0.02);
}

/** A burst of filtered noise. */
function burst(
  kit: Kit,
  filter: BiquadFilterType,
  hz: number,
  seconds: number,
  peak: number,
  start = 0,
): void {
  const { ctx } = kit;
  const t0 = ctx.currentTime + start;
  const source = ctx.createBufferSource();
  source.buffer = kit.noise;
  const biquad = ctx.createBiquadFilter();
  biquad.type = filter;
  biquad.frequency.value = hz;
  const gain = ctx.createGain();
  envelope(gain, t0, seconds, peak);
  source.connect(biquad);
  biquad.connect(gain);
  gain.connect(kit.out);
  source.start(t0, kit.random() * 0.1);
  source.stop(t0 + seconds + 0.02);
}

/** A quick attack and an exponential fade to silence. */
function envelope(
  gain: GainNode,
  t0: number,
  seconds: number,
  peak: number,
): void {
  const attack = Math.min(0.006, seconds / 4);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(peak, t0 + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + seconds);
}

const SOUNDS: Record<SoundName, (kit: Kit) => void> = {
  pop(kit) {
    const { pop } = CONFIG.audio;
    // A small random pitch change for each hit.
    const spread = 1 + (kit.random() * 2 - 1) * pop.pitchSpread;
    tone(
      kit,
      "sine",
      [
        [0, pop.fromHz * spread],
        [pop.dropSeconds, pop.toHz * spread],
      ],
      pop.totalSeconds,
      1,
    );
    burst(
      kit,
      "bandpass",
      pop.noiseHz * spread,
      pop.noiseSeconds,
      pop.noiseGain,
    );
  },
  chime(kit) {
    const { chime } = CONFIG.audio;
    chime.notes.forEach((hz, index) => {
      tone(
        kit,
        "sine",
        [[0, hz]],
        chime.totalSeconds - index * chime.noteSeconds,
        0.5,
        index * chime.noteSeconds,
      );
    });
  },
  knock(kit) {
    const { knock } = CONFIG.audio;
    tone(
      kit,
      "triangle",
      [
        [0, knock.fromHz],
        [knock.totalSeconds * 0.6, knock.toHz],
      ],
      knock.totalSeconds,
      1,
    );
    burst(kit, "lowpass", 700, 0.03, 0.4);
  },
  climb(kit) {
    const { climb } = CONFIG.audio;
    const { totalSeconds } = climb;
    // The boing: the pitch jumps up and wobbles down. The groan: a low buzz behind a filter.
    tone(
      kit,
      "sine",
      [
        [0, climb.boingFromHz],
        [totalSeconds * 0.3, climb.boingToHz],
        [totalSeconds, climb.boingFromHz * 1.2],
      ],
      totalSeconds,
      0.7,
    );
    tone(
      kit,
      "sawtooth",
      [
        [0, climb.groanHz * 1.3],
        [totalSeconds, climb.groanHz * 0.8],
      ],
      totalSeconds,
      0.5,
      0,
      climb.groanFilterHz,
    );
  },
  crunch(kit) {
    const { crunch } = CONFIG.audio;
    burst(kit, "highpass", crunch.filterHz, crunch.totalSeconds * 0.5, 0.9);
    burst(
      kit,
      "bandpass",
      crunch.filterHz * 0.6,
      crunch.totalSeconds * 0.5,
      0.7,
      crunch.totalSeconds * 0.4,
    );
  },
  thud(kit) {
    const { thud } = CONFIG.audio;
    tone(
      kit,
      "sine",
      [
        [0, thud.fromHz],
        [thud.totalSeconds, thud.toHz],
      ],
      thud.totalSeconds,
      0.9,
    );
    burst(kit, "lowpass", thud.filterHz, thud.totalSeconds * 0.5, 0.5);
  },
};

/** White noise for the bursts: half a second is enough, each burst starts at a random point. */
function makeNoise(ctx: AudioContext, random: () => number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 0.5);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = random() * 2 - 1;
  }
  return buffer;
}

/**
 * The game audio: one context, the music loop, and the sounds made in code. When there is no
 * context (no Web Audio, or a test run), every call is a no-op and nothing throws.
 */
export function createAudio(
  deps: AudioDeps,
  storedMuted: string | null,
): Audio {
  let state = createAudioState(storedMuted);
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let musicGain: GainNode | null = null;
  let kit: Kit | null = null;
  let screen: SessionState = "intro";
  let musicPlaying = false;
  let played = 0;

  function fadeMusic(): void {
    if (ctx === null || musicGain === null) {
      return;
    }
    musicGain.gain.setTargetAtTime(
      musicVolume(screen),
      ctx.currentTime,
      CONFIG.audio.fadeSeconds / 3,
    );
  }

  function applyMute(): void {
    if (ctx !== null && master !== null) {
      master.gain.setTargetAtTime(audioGain(state), ctx.currentTime, 0.02);
    }
  }

  async function loadMusic(
    context: AudioContext,
    target: AudioNode,
  ): Promise<void> {
    try {
      const data = await deps.fetchMusic();
      const buffer = await context.decodeAudioData(data);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(target);
      source.start();
      musicPlaying = true;
    } catch (error) {
      // No music is not an error for the player: the game still runs.
      console.warn("Cannot play the music.", error);
    }
  }

  function start(): void {
    try {
      ctx = deps.createContext();
      if (ctx === null) {
        return;
      }
      master = ctx.createGain();
      master.gain.value = audioGain(state);
      master.connect(ctx.destination);
      musicGain = ctx.createGain();
      musicGain.gain.value = musicVolume(screen);
      musicGain.connect(master);
      const effects = ctx.createGain();
      effects.gain.value = CONFIG.audio.effectsVolume;
      effects.connect(master);
      kit = {
        ctx,
        out: effects,
        noise: makeNoise(ctx, deps.random),
        random: deps.random,
      };
      void loadMusic(ctx, musicGain);
    } catch {
      // A broken audio setup must never stop the game.
      ctx = null;
      kit = null;
    }
  }

  return {
    unlock() {
      const first = state.phase === "locked";
      state = unlock(state);
      if (first) {
        start();
      }
      if (ctx !== null && ctx.state !== "running") {
        // Safari starts a context as suspended: the gesture resumes it.
        ctx.resume().catch(() => undefined);
      }
    },
    toggleMute() {
      state = toggleMute(state);
      saveMuted(state);
      applyMute();
      return state.muted;
    },
    muted: () => state.muted,
    setScreen(value) {
      screen = value;
      fadeMusic();
    },
    play(name) {
      if (kit === null || state.muted) {
        return;
      }
      try {
        SOUNDS[name](kit);
        played += 1;
      } catch {
        // A sound that fails is lost. The game goes on.
      }
    },
    info: () => ({
      unlocked: state.phase === "unlocked",
      muted: state.muted,
      hasContext: ctx !== null,
      musicPlaying,
      played,
    }),
  };
}
