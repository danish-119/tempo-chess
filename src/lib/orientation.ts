/**
 * Which side of the board is at the bottom.
 *
 * The player's preference is kept in their settings: "auto" lets each screen choose (the side the player had in the
 * game, the side to move in a saved mistake, White on an empty analysis board), or the player can pin White or Black
 * to the bottom. Turning the board on any viewing screen pins the side it now shows, so the choice follows the player
 * to the next screen and the next visit. Orientation only changes how the board is drawn, never the position.
 *
 * Boards where the player is playing or solving as one side (Play, puzzles, endgames, lessons, an online game they
 * are seated in) keep that side at the bottom and do not use this preference.
 */
export type Orientation = "white" | "black";
export type OrientationPreference = "auto" | Orientation;

export const ORIENTATION_PREFERENCES: readonly OrientationPreference[] = ["auto", "white", "black"];

/** The orientation to draw: the pinned side, or the screen's own choice when the preference is "auto". */
export function resolveOrientation(preference: OrientationPreference, natural: Orientation): Orientation {
  return preference === "auto" ? natural : preference;
}

export function oppositeOrientation(o: Orientation): Orientation {
  return o === "white" ? "black" : "white";
}

/** The orientation that puts `color` at the bottom. */
export function orientationFor(color: "w" | "b"): Orientation {
  return color === "w" ? "white" : "black";
}
