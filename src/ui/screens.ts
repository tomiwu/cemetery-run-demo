import { CONFIG } from "../config";
import type { RoundResult } from "../logic/round";
import type { SessionEvent, SessionState } from "../logic/session";
import { STRINGS } from "../strings";
import type { EdgeArrow } from "./edgeArrow";

/** What the player drives to now: the chapel (no coffin) or the dug grave (coffin in the hearse). */
export type Goal = "chapel" | "grave";

export interface Screens {
  /** Show the screen for a session state. Other screens go away. */
  show: (state: SessionState) => void;
  /** Show the score in the HUD. */
  setScore: (score: number) => void;
  /** Show the time left in the HUD as m:ss. */
  setTimeLeft: (seconds: number) => void;
  /** Show the coffin icon: an outline at the chapel, filled in the hearse. */
  setCoffin: (coffin: "atChapel" | "inHearse") => void;
  /** Show the inside counter: the slots of the zombies in the hearse. */
  setInside: (inside: number) => void;
  /** Show the edge arrow for the goal. Null hides it (the goal is on the screen). */
  setGoal: (goal: Goal, arrow: EdgeArrow | null) => void;
  /** Show the banner "Wave N" for a wave (0 is the first wave). It goes away by itself. */
  showWave: (wave: number) => void;
  /** The result that the end screen shows. Call it before `show("ended")`. */
  setResult: (result: RoundResult) => void;
}

/** Seconds as m:ss. The display rounds up, so 0:00 shows only at the end. */
export function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds - 1e-9));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${String(minutes)}:${rest < 10 ? "0" : ""}${String(rest)}`;
}

const SVG = "http://www.w3.org/2000/svg";

/** A coffin outline as an SVG icon. The fill is set by the CSS state of the parent. */
function coffinIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "coffin-icon");
  svg.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS(SVG, "path");
  shape.setAttribute("d", "M9 2h6l4 6-3 14H8L5 8z");
  svg.append(shape);
  return svg;
}

/** A small round zombie head with two eyes as an SVG icon. The fill is set by the CSS state of the slot. */
function headIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "inside-icon");
  svg.setAttribute("aria-hidden", "true");
  const face = document.createElementNS(SVG, "path");
  face.setAttribute("class", "inside-face");
  face.setAttribute(
    "d",
    "M12 3c5 0 8 3.4 8 8.2 0 3.4-1.6 6.1-3.5 7.8H7.5C5.6 17.3 4 14.6 4 11.2 4 6.4 7 3 12 3z",
  );
  const eyes = document.createElementNS(SVG, "path");
  eyes.setAttribute("class", "inside-eyes");
  eyes.setAttribute("d", "M8 9.5h2.8v3H8zM13.2 9.5H16v3h-2.8zM9.5 15.5h5");
  svg.append(face, eyes);
  return svg;
}

/** The arrow of the edge arrow: it points up before it is turned. */
function arrowIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "edge-arrow-icon");
  svg.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS(SVG, "path");
  shape.setAttribute("d", "M12 2l9 17-9-4-9 4z");
  svg.append(shape);
  return svg;
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/** DOM overlay screens. A tap on a screen sends one session event to `send`. */
export function createScreens(
  root: HTMLElement,
  send: (event: SessionEvent) => void,
): Screens {
  function tapScreen(className: string, event: SessionEvent): HTMLElement {
    const screen = element("div", `screen ${className}`);
    screen.addEventListener("pointerdown", (pointer) => {
      pointer.preventDefault();
      send(event);
    });
    return screen;
  }

  function introScreen(): HTMLElement {
    const screen = tapScreen("screen-intro", "skip");
    screen.append(element("p", "skip-hint", STRINGS.tapToSkip));
    return screen;
  }

  function readyScreen(): HTMLElement {
    const screen = tapScreen("screen-ready", "tap");
    screen.append(
      element("h1", "title", STRINGS.title),
      element("p", "start", STRINGS.tapToStart),
      element("p", "hint", STRINGS.controlHint),
    );
    return screen;
  }

  function endScreen(result: RoundResult): HTMLElement {
    const screen = element("div", "screen screen-end");
    const card = element("div", "end-card");
    const line = (className: string, label: string, value: number) =>
      element("p", `end-line ${className}`, `${label} ${String(value)}`);
    const again = element("button", "play-again", STRINGS.playAgain);
    again.type = "button";
    again.addEventListener("click", () => {
      send("restart");
    });
    card.append(
      element("h2", "end-title", STRINGS.endTitle),
      line("end-deliveries", STRINGS.deliveries, result.deliveries),
      line("end-popped", STRINGS.zombiesPopped, result.popped),
      line("end-total", STRINGS.total, result.score),
      again,
    );
    screen.append(card);
    return screen;
  }

  const hud = element("div", "hud");
  const timeText = element("p", "hud-time");
  timeText.setAttribute("aria-label", STRINGS.timeLeft);
  const scoreText = element("p", "hud-score");
  const coffin = element("div", "hud-coffin");
  coffin.append(coffinIcon());
  const waveText = element("p", "hud-wave");
  waveText.setAttribute("role", "status");
  waveText.style.animationDuration = `${String(CONFIG.waves.bannerSeconds)}s`;
  const insideBox = element("div", "hud-inside");
  const insideSlots = Array.from({ length: CONFIG.climb.loseCoffinAt }, () => {
    const slot = element("span", "inside-slot");
    slot.append(headIcon());
    insideBox.append(slot);
    return slot;
  });
  hud.append(timeText, scoreText, coffin, insideBox, waveText);
  const edge = element("div", "edge-arrow");
  edge.hidden = true;
  edge.append(arrowIcon());
  hud.append(edge);
  let result: RoundResult = { deliveries: 0, popped: 0, score: 0 };
  let shownTime = "";
  function setTimeLeft(seconds: number): void {
    const text = formatTime(seconds);
    if (text !== shownTime) {
      shownTime = text;
      timeText.textContent = text;
    }
  }
  setTimeLeft(0);
  function setCoffin(state: "atChapel" | "inHearse"): void {
    if (coffin.dataset["state"] !== state) {
      coffin.dataset["state"] = state;
      coffin.setAttribute(
        "aria-label",
        state === "atChapel" ? STRINGS.coffinAtChapel : STRINGS.coffinInHearse,
      );
    }
  }
  setCoffin("atChapel");
  let shownInside = -1;
  function setInside(inside: number): void {
    if (inside === shownInside) {
      return;
    }
    shownInside = inside;
    for (const [index, slot] of insideSlots.entries()) {
      slot.dataset["state"] = index < inside ? "filled" : "empty";
    }
    // One more and the coffin is lost: the slots blink.
    insideBox.classList.toggle(
      "blink",
      inside === CONFIG.climb.loseCoffinAt - 1,
    );
    insideBox.setAttribute(
      "aria-label",
      STRINGS.zombiesInside(inside, CONFIG.climb.loseCoffinAt),
    );
  }
  setInside(0);
  function setGoal(goal: Goal, arrow: EdgeArrow | null): void {
    edge.dataset["goal"] = goal;
    edge.setAttribute(
      "aria-label",
      goal === "chapel" ? STRINGS.goalChapel : STRINGS.goalGrave,
    );
    edge.hidden = arrow === null;
    if (arrow !== null) {
      edge.style.transform = `translate(${arrow.x.toFixed(1)}px, ${arrow.y.toFixed(1)}px) rotate(${arrow.angle.toFixed(3)}rad)`;
    }
  }
  function showWave(wave: number): void {
    waveText.textContent = STRINGS.wave(wave + 1);
    // Start the CSS animation again, also when the banner still shows.
    waveText.classList.remove("show");
    waveText.getBoundingClientRect();
    waveText.classList.add("show");
  }
  let shownScore = -1;
  function setScore(score: number): void {
    if (score !== shownScore) {
      shownScore = score;
      scoreText.textContent = `${STRINGS.score} ${String(score)}`;
    }
  }
  setScore(0);

  return {
    setScore,
    setTimeLeft,
    setCoffin,
    setInside,
    setGoal,
    showWave,
    setResult(value) {
      result = value;
    },
    show(state) {
      root.replaceChildren();
      if (state === "playing") {
        waveText.classList.remove("show");
        root.append(hud);
      }
      if (state === "ended") {
        root.append(endScreen(result));
      }
      if (state === "intro") {
        root.append(introScreen());
      } else if (state === "ready") {
        root.append(readyScreen());
      }
    },
  };
}
