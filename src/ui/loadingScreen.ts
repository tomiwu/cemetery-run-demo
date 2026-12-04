import { STRINGS } from "../strings";

export interface LoadingScreen {
  /** Show the progress, 0..1. */
  setProgress: (fraction: number) => void;
  /** Hide the screen with a short fade. The taps reach the game after it. */
  hide: () => void;
  /** True while the screen shows. */
  visible: () => boolean;
}

/**
 * The loading screen. The page (`index.html`) has the markup, so that it shows before the
 * script runs: a candle, the label and a bar in the Candle Graphite colours.
 */
export function createLoadingScreen(root: HTMLElement): LoadingScreen {
  const label = root.querySelector<HTMLElement>(".loading-label");
  const bar = root.querySelector<HTMLElement>(".loading-bar");
  if (label === null || bar === null) {
    throw new Error("The loading screen markup is missing.");
  }
  label.textContent = STRINGS.loading;
  root.setAttribute("aria-label", STRINGS.loading);
  let shown = true;
  return {
    setProgress(fraction) {
      const value = Math.min(1, Math.max(0, fraction));
      bar.style.transform = `scaleX(${value.toFixed(3)})`;
      root.setAttribute("aria-valuenow", String(Math.round(value * 100)));
    },
    hide() {
      shown = false;
      root.classList.add("done");
      // The fade ends: take the screen out of the page, so it cannot catch a tap.
      const remove = (): void => {
        root.hidden = true;
      };
      // The bar has its own transition and its event bubbles: only the fade of the screen counts.
      root.addEventListener("transitionend", (event) => {
        if (event.target === root) {
          remove();
        }
      });
      // A browser without the transition (reduced motion) never sends the event.
      window.setTimeout(remove, 600);
    },
    visible: () => shown,
  };
}
