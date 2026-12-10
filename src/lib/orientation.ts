/**
 * Which side of the board is at the bottom.
 *
 * The player's preference is kept in their settings: "auto" lets each screen choose (their own side in a game they
 * played, found through the Chess.com username they linked on the Account page, and White in anyone else's game or on
 * an empty board), or the player can pin White or Black to the bottom. Flipping a board turns only that board, for as
 * long as it is open; the preference is changed only in Settings. Orientation only changes how the board is drawn,
 * never the position.
 *
 * Boards where the player is playing or solving as one side (Play, puzzles, endgames, lessons, an online game they
 * are seated in) keep that side at the bottom, and a saved mistake always shows the side that has to find the move;
 * those boards do not use the preference.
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

/**
 * A game's own orientation: Black at the bottom when the player's linked username played Black, White otherwise
 * (their games as White, and everyone else's games). Chess.com usernames are not case-sensitive.
 */
export function gameOrientation(linked: string, players: { white: string; black: string }): Orientation {
  const me = linked.trim().toLowerCase();
  return me && players.black.trim().toLowerCase() === me ? "black" : "white";
}
