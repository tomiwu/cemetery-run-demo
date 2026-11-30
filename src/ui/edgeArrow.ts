/** Where the HUD edge arrow stands and where it points. */
export interface EdgeArrow {
  /** Offset from the middle of the screen in pixels (x right, y down). */
  x: number;
  y: number;
  /** Angle in radians: 0 points up, positive turns clockwise. */
  angle: number;
}

/** A point in normalised screen coordinates (-1..1, y up). */
export interface Ndc {
  x: number;
  y: number;
}

/**
 * The edge arrow for a goal. `goal` and `origin` are in normalised screen coordinates. `origin` is
 * the player (the hearse): the arrow points from there to the goal and stands where that line
 * leaves the safe area. `behind` is true when the goal is behind the camera. The arrow is null when
 * the goal is in the safe area of the screen (`margin` pixels from the edge, `top` pixels from the
 * top edge).
 */
export function edgeArrow(
  goal: Ndc,
  origin: Ndc,
  behind: boolean,
  width: number,
  height: number,
  margin: number,
  top: number,
): EdgeArrow | null {
  // A point behind the camera comes out mirrored from the projection.
  const sign = behind ? -1 : 1;
  const px = sign * goal.x * (width / 2);
  const py = -sign * goal.y * (height / 2);
  const left = width / 2 - margin;
  const up = height / 2 - top;
  const down = height / 2 - margin;
  if (!behind && Math.abs(px) <= left && py >= -up && py <= down) {
    return null;
  }
  let ox = origin.x * (width / 2);
  let oy = -origin.y * (height / 2);
  if (Math.abs(ox) > left || oy < -up || oy > down) {
    // The player is not in the safe area: start at the middle of the screen.
    ox = 0;
    oy = 0;
  }
  const dx = px - ox;
  const dy = py - oy;
  if (dx === 0 && dy === 0) {
    // Straight behind the camera: point down.
    return { x: 0, y: down, angle: Math.PI };
  }
  // The distance along the line, as a share of (dx, dy), to the edge of the safe area.
  const reachX =
    dx > 0 ? (left - ox) / dx : dx < 0 ? (-left - ox) / dx : Infinity;
  const reachY =
    dy > 0 ? (down - oy) / dy : dy < 0 ? (-up - oy) / dy : Infinity;
  const reach = Math.min(reachX, reachY);
  return {
    x: ox + dx * reach,
    y: oy + dy * reach,
    angle: Math.atan2(dx, -dy),
  };
}
