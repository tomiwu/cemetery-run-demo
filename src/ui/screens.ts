import { CONFIG } from "../config";
import { powerUpSeconds, type ActivePowerUp } from "../logic/powerups";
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
  /** Show the icon of the active power-up with a ring for its time left. Null hides it. */
  setPowerUp: (active: ActivePowerUp | null) => void;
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

/** A flame as an SVG icon (the flamethrower). */
function flameIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "powerup-icon powerup-flame");
  svg.setAttribute("aria-hidden", "true");
  const outer = document.createElementNS(SVG, "path");
  outer.setAttribute("class", "powerup-fill");
  outer.setAttribute(
    "d",
    "M12 2c.6 4 6.5 6.4 6.5 12.4a6.5 6.5 0 0 1-13 0c0-3 1.7-4.8 3-6.9.7 1 1.2 1.9 1.6 3C11.3 8.3 12 5.6 12 2z",
  );
  const inner = document.createElementNS(SVG, "path");
  inner.setAttribute("class", "powerup-core");
  inner.setAttribute(
    "d",
    "M12 12c.3 2 2.8 3 2.8 5.6a2.8 2.8 0 0 1-5.6 0c0-1.5.9-2.2 1.5-3.4.6.4.9.9 1.1 1.4.2-1 .2-2.2.2-3.6z",
  );
  svg.append(outer, inner);
  return svg;
}

/** A flame-arrow as an SVG icon (the boost): an arrow that points up, with a flame tail. */
function boostIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "powerup-icon powerup-boost");
  svg.setAttribute("aria-hidden", "true");
  const arrow = document.createElementNS(SVG, "path");
  arrow.setAttribute("class", "powerup-fill");
  arrow.setAttribute("d", "M12 2l7.5 8.5h-4.6V16H9.1v-5.5H4.5z");
  const tail = document.createElementNS(SVG, "path");
  tail.setAttribute("class", "powerup-core");
  tail.setAttribute(
    "d",
    "M12 22.5c-2.4-1.8-3.2-3.5-2.6-5.5.8.7 1.6 1 2.6 1s1.8-.3 2.6-1c.6 2-.2 3.7-2.6 5.5z",
  );
  svg.append(arrow, tail);
  return svg;
}

/** Radius of the ring in the 48 px box of the power-up icon, and its length. */
const RING_RADIUS = 21;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** The ring that shows the time left: a track and an arc that gets shorter. */
function ringIcon(): { svg: SVGSVGElement; arc: SVGCircleElement } {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("class", "powerup-ring");
  svg.setAttribute("aria-hidden", "true");
  const track = document.createElementNS(SVG, "circle");
  track.setAttribute("class", "powerup-track");
  const arc = document.createElementNS(SVG, "circle");
  arc.setAttribute("class", "powerup-arc");
  for (const circle of [track, arc]) {
    circle.setAttribute("cx", "24");
    circle.setAttribute("cy", "24");
    circle.setAttribute("r", String(RING_RADIUS));
  }
  arc.setAttribute("stroke-dasharray", String(RING_LENGTH));
  // The arc starts at the top and runs clockwise.
  arc.setAttribute("transform", "rotate(-90 24 24)");
  svg.append(track, arc);
  return { svg, arc };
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
  // The power-up: the icon in a ring that runs down, and the name below. Hidden without a power-up.
  const powerUpBox = element("div", "hud-powerup");
  powerUpBox.hidden = true;
  const ring = ringIcon();
  const powerUpIcons = { boost: boostIcon(), flame: flameIcon() };
  const powerUpName = element("span", "powerup-name");
  const powerUpFace = element("div", "powerup-face");
  powerUpFace.append(ring.svg, powerUpIcons.boost, powerUpIcons.flame);
  powerUpBox.append(powerUpFace, powerUpName);
  hud.append(timeText, scoreText, coffin, insideBox, waveText, powerUpBox);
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
  let shownPowerUp = "";
  function setPowerUp(active: ActivePowerUp | null): void {
    powerUpBox.hidden = active === null;
    if (active === null) {
      shownPowerUp = "";
      return;
    }
    const share = Math.min(
      1,
      Math.max(0, active.secondsLeft / powerUpSeconds(active.type)),
    );
    const whole = Math.ceil(active.secondsLeft - 1e-9);
    // The arc length changes with each step: the text and the labels change only with a new second.
    ring.arc.setAttribute(
      "stroke-dashoffset",
      (RING_LENGTH * (1 - share)).toFixed(2),
    );
    const key = `${active.type}${String(whole)}`;
    if (key !== shownPowerUp) {
      shownPowerUp = key;
      const name =
        active.type === "boost" ? STRINGS.powerUpBoost : STRINGS.powerUpFlame;
      powerUpBox.dataset["type"] = active.type;
      powerUpName.textContent = name;
      powerUpBox.setAttribute("aria-label", STRINGS.powerUpLeft(name, whole));
    }
  }
  setPowerUp(null);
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
    setPowerUp,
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
