/** Drifting dry leaves (look only). Pure: the caller gives the time and the random function. */

export interface LeafCounts {
  /** The most leaves that the scene may have. */
  max: number;
  count: number;
  /** The count for players who ask for less motion. */
  reducedCount: number;
}

/** The box around the centre in which the leaves drift: the side in metres and the height. */
export interface LeafArea {
  size: number;
  height: number;
}

export interface Leaf {
  /** Start place as a share of the box (0..1) in x, y and z. */
  u: number;
  v: number;
  w: number;
  /** Drift in m/s: sideways wind and the slow fall. */
  driftX: number;
  driftZ: number;
  fall: number;
  /** Sway: amplitude (m), speed (rad/s) and phase (rad). */
  sway: number;
  swaySpeed: number;
  phase: number;
  /** Spin in rad/s. */
  spin: number;
  /** Size factor, 0.7..1.3. */
  scale: number;
}

/** The number of leaves for the motion setting. */
export function leafCount(reduced: boolean, counts: LeafCounts): number {
  const wanted = reduced ? counts.reducedCount : counts.count;
  return Math.max(0, Math.min(counts.max, Math.floor(wanted)));
}

export function makeLeaves(count: number, random: () => number): Leaf[] {
  return Array.from({ length: count }, () => ({
    u: random(),
    v: random(),
    w: random(),
    driftX: 0.25 + random() * 0.3,
    driftZ: -0.1 + random() * 0.2,
    fall: 0.12 + random() * 0.18,
    sway: 0.2 + random() * 0.4,
    swaySpeed: 0.6 + random() * 0.8,
    phase: random() * Math.PI * 2,
    spin: (random() - 0.5) * 1.6,
    scale: 0.7 + random() * 0.6,
  }));
}

/** A value in 0..range, wrapped. */
function wrap(value: number, range: number): number {
  const rest = value % range;
  return rest < 0 ? rest + range : rest;
}

export interface LeafPlace {
  x: number;
  y: number;
  z: number;
  /** Turn around the vertical axis and the tumble, in radians. */
  turn: number;
  tumble: number;
}

/**
 * Where a leaf is at a time. The leaf drifts in a box that follows the centre: a leaf that
 * leaves the box on one side comes in on the other side, so the density near the player stays the same.
 */
export function leafAt(
  leaf: Leaf,
  seconds: number,
  centre: { x: number; z: number },
  area: LeafArea,
): LeafPlace {
  const { size, height } = area;
  const half = size / 2;
  const swayX = leaf.sway * Math.sin(leaf.swaySpeed * seconds + leaf.phase);
  const swayZ = leaf.sway * Math.cos(leaf.swaySpeed * seconds + leaf.phase);
  const x =
    wrap(
      leaf.u * size + leaf.driftX * seconds + swayX - (centre.x - half),
      size,
    ) +
    (centre.x - half);
  const z =
    wrap(
      leaf.w * size + leaf.driftZ * seconds + swayZ - (centre.z - half),
      size,
    ) +
    (centre.z - half);
  // The leaf falls slowly and comes back at the top.
  const y = height - wrap(height * leaf.v + leaf.fall * seconds, height);
  return {
    x,
    y,
    z,
    turn: leaf.spin * seconds + leaf.phase,
    tumble: 0.8 * Math.sin(leaf.swaySpeed * 1.7 * seconds + leaf.phase),
  };
}
