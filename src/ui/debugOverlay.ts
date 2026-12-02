import { STRINGS } from "../strings";

export interface DebugNumbers {
  fps: number;
  level: string;
  drawCalls: number;
  triangles: number;
}

export interface DebugOverlay {
  /** Show new numbers. It changes the page only about 4 times each second. */
  update: (numbers: DebugNumbers, nowSeconds: number) => void;
}

/** The text of the overlay: one line for each number. */
export function debugText(numbers: DebugNumbers): string {
  return [
    `${STRINGS.debugFps}: ${String(Math.round(numbers.fps))}`,
    `${STRINGS.debugLevel}: ${numbers.level}`,
    `${STRINGS.debugDrawCalls}: ${String(numbers.drawCalls)}`,
    `${STRINGS.debugTriangles}: ${String(numbers.triangles)}`,
  ].join("\n");
}

/** A small box in a corner of the page (`?debug=1`). */
export function createDebugOverlay(parent: HTMLElement): DebugOverlay {
  const box = document.createElement("pre");
  box.className = "debug-overlay";
  box.setAttribute("aria-hidden", "true");
  box.dataset["testid"] = "debug-overlay";
  parent.append(box);
  let shownAt = -Infinity;
  return {
    update(numbers, nowSeconds) {
      if (nowSeconds - shownAt < 0.25) {
        return;
      }
      shownAt = nowSeconds;
      box.textContent = debugText(numbers);
    },
  };
}
