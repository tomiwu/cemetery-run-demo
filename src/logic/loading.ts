/**
 * Progress of the loading screen. The items (models, fonts, music) have weights. The page is
 * ready when the required items are done and the other items are done too, or when the caller
 * stops waiting for them (a slow or failed music file must not hold the player).
 */
export interface LoadTracker {
  /** Set the progress of one item, 0..1. It never goes back. An unknown name does nothing. */
  set: (name: string, fraction: number) => void;
  /** Weighted progress of all items, 0..1. It shows 1 after `stopWaiting` and a done required item. */
  progress: () => number;
  /** The required items are done, and the others are done or no longer awaited. */
  ready: () => boolean;
  /** Stop waiting for the items that are not required. */
  stopWaiting: () => void;
}

export function createLoadTracker(
  weights: Readonly<Record<string, number>>,
  required: readonly string[],
): LoadTracker {
  const names = Object.keys(weights);
  const values = new Map<string, number>(names.map((name) => [name, 0]));
  const total = names.reduce((sum, name) => sum + (weights[name] ?? 0), 0);
  let waiting = true;

  const done = (name: string): boolean => (values.get(name) ?? 0) >= 1;
  const ready = (): boolean =>
    required.every(done) && (!waiting || names.every(done));

  return {
    set(name, fraction) {
      const old = values.get(name);
      if (old === undefined || !Number.isFinite(fraction)) {
        return;
      }
      values.set(name, Math.max(old, Math.min(1, Math.max(0, fraction))));
    },
    progress() {
      if (ready()) {
        return 1;
      }
      if (total <= 0) {
        return 0;
      }
      let sum = 0;
      for (const name of names) {
        sum += (weights[name] ?? 0) * (values.get(name) ?? 0);
      }
      return sum / total;
    },
    ready,
    stopWaiting() {
      waiting = false;
    },
  };
}
