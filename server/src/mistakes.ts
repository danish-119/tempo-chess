import { Chess } from "chess.js";

/**
 * The rules for a saved mistake, kept pure so they are easy to test: the position must be a legal one, the move the
 * player made and every better move they recorded must be legal in it, and moves are stored in one notation (UCI,
 * such as e2e4 or e7e8q) with SAN worked out here for display, so the two can never disagree.
 */
export const CLASSIFICATIONS = ["inaccuracy", "mistake", "blunder"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export const RECALL_RESULTS = ["remembered", "partial", "forgot"] as const;
export type RecallResult = (typeof RECALL_RESULTS)[number];

/** Better moves a player may record for one position. */
export const MAX_ALTERNATIVES = 8;

export const UCI_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export interface CheckedMove {
  uci: string;
  san: string;
}

export interface CheckedPosition {
  /** The FEN as chess.js writes it. */
  fen: string;
  side: "w" | "b";
  moveNumber: number;
  played: CheckedMove;
  alternatives: CheckedMove[];
}

function play(fen: string, uci: string): CheckedMove | null {
  if (!UCI_PATTERN.test(uci)) return null;
  try {
    const m = new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return { uci: `${m.from}${m.to}${m.promotion ?? ""}`, san: m.san };
  } catch {
    return null;
  }
}

/** Check a mistake's position and moves; a string is the reason it was refused (safe to show). */
export function checkPosition(fen: string, playedUci: string, alternativeUcis: readonly string[]): CheckedPosition | string {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return "The position is not a legal chess position.";
  }
  const normalised = chess.fen();
  const played = play(normalised, playedUci);
  if (!played) return "The move played is not legal in this position.";
  if (alternativeUcis.length === 0) return "Add at least one better move.";
  if (alternativeUcis.length > MAX_ALTERNATIVES) return `Record at most ${MAX_ALTERNATIVES} better moves.`;
  const alternatives: CheckedMove[] = [];
  for (const uci of alternativeUcis) {
    const alt = play(normalised, uci);
    if (!alt) return "One of the better moves is not legal in this position.";
    if (alt.uci === played.uci) return "A better move cannot be the move that was played.";
    if (alternatives.some((a) => a.uci === alt.uci)) return "The same better move is listed twice.";
    alternatives.push(alt);
  }
  const [, turn, , , , full] = normalised.split(" ");
  return { fen: normalised, side: turn === "b" ? "b" : "w", moveNumber: Number(full) || 1, played, alternatives };
}
