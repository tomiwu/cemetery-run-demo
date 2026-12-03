import { STRINGS } from "../strings";

const SVG = "http://www.w3.org/2000/svg";

/** A speaker as an SVG icon: sound waves when the sound is on, a slash when it is muted. */
function speakerIcon(): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "mute-icon");
  svg.setAttribute("aria-hidden", "true");
  const body = document.createElementNS(SVG, "path");
  body.setAttribute("d", "M4 9h4l5-4v14l-5-4H4z");
  const waves = document.createElementNS(SVG, "path");
  waves.setAttribute("class", "mute-waves");
  waves.setAttribute("fill", "none");
  waves.setAttribute("d", "M16.5 9a4.5 4.5 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11");
  const slash = document.createElementNS(SVG, "path");
  slash.setAttribute("class", "mute-slash");
  slash.setAttribute("fill", "none");
  slash.setAttribute("d", "M17 9l5 6M22 9l-5 6");
  svg.append(body, waves, slash);
  return svg;
}

/**
 * The mute button, always at the top right. It lives outside the screens, so it stays on every
 * screen. A tap on it does nothing else: the event does not reach the screen or the joystick.
 */
export function createMuteButton(
  parent: HTMLElement,
  muted: boolean,
  onToggle: () => boolean,
): { setMuted: (muted: boolean) => void } {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mute-button";
  button.append(speakerIcon());

  function setMuted(value: boolean): void {
    button.dataset["muted"] = String(value);
    button.setAttribute("aria-label", value ? STRINGS.unmute : STRINGS.mute);
  }
  setMuted(muted);

  // A press must not start, skip or steer. Keys still reach the game, so a focused button does not stop WASD.
  for (const type of ["pointerdown", "pointermove"]) {
    button.addEventListener(type, (event) => {
      event.stopPropagation();
    });
  }
  button.addEventListener("click", () => {
    setMuted(onToggle());
  });
  parent.append(button);
  return { setMuted };
}
