import { Chess } from "chess.js";

/**
 * The rules for a saved mistake, kept pure so they are easy to test: the position must be a legal one, and every move
 * the player recorded must be legal where it is played. That covers the move they made, how the opponent punishes it
 * (a line after that move) and each better line (from the position, as long or short as they like). Moves are stored
 * in one notation (UCI, such as e2e4 or e7e8q) with SAN worked out here for display, so the two can never disagree.
 */
export const CLASSIFICATIONS = ["inaccuracy", "mistake", "miss", "blunder"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export const RECALL_RESULTS = ["remembered", "partial", "forgot"] as const;
export type RecallResult = (typeof RECALL_RESULTS)[number];

/** Better lines a player may record for one position. */
export const MAX_ALTERNATIVES = 8;
/** Moves in one line (a better line, or the punishment after the move played). */
export const MAX_LINE_MOVES = 40;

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
  /** The opponent's punishment and what follows, after the move played (may be empty). */
  punishment: CheckedMove[];
  /** Each better line starts from the position. */
  alternatives: CheckedMove[][];
}

/** Play a line of UCI moves from `fen`; null when one of them is not legal where it is played. */
function playLine(fen: string, ucis: readonly string[]): CheckedMove[] | null {
  const chess = new Chess(fen);
  const out: CheckedMove[] = [];
  for (const uci of ucis) {
    if (!UCI_PATTERN.test(uci)) return null;
    try {
      const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      out.push({ uci: `${m.from}${m.to}${m.promotion ?? ""}`, san: m.san });
    } catch {
      return null;
    }
  }
  return out;
}

/** Check a mistake's position and lines; a string is the reason it was refused (safe to show). */
export function checkPosition(fen: string, playedUci: string, alternativeLines: readonly (readonly string[])[], punishmentUcis: readonly string[] = []): CheckedPosition | string {
  let normalised: string;
  try {
    normalised = new Chess(fen).fen();
  } catch {
    return "The position is not a legal chess position.";
  }
  const playedLine = playLine(normalised, [playedUci]);
  if (!playedLine) return "The move played is not legal in this position.";
  const [played] = playedLine;

  if (punishmentUcis.length > MAX_LINE_MOVES) return `A line can have at most ${MAX_LINE_MOVES} moves.`;
  const punishment = playLine(normalised, [played.uci, ...punishmentUcis])?.slice(1);
  if (!punishment) return "A move in how the opponent punishes it is not legal there.";

  if (alternativeLines.length === 0) return "Add at least one better move.";
  if (alternativeLines.length > MAX_ALTERNATIVES) return `Record at most ${MAX_ALTERNATIVES} better lines.`;
  const alternatives: CheckedMove[][] = [];
  for (const ucis of alternativeLines) {
    if (ucis.length === 0) return "A better line needs at least one move.";
    if (ucis.length > MAX_LINE_MOVES) return `A line can have at most ${MAX_LINE_MOVES} moves.`;
    const line = playLine(normalised, ucis);
    if (!line) return "A move in one of the better lines is not legal there.";
    if (line[0].uci === played.uci) return "A better line cannot start with the move that was played.";
    const key = line.map((m) => m.uci).join(" ");
    if (alternatives.some((a) => a.map((m) => m.uci).join(" ") === key)) return "The same better line is listed twice.";
    alternatives.push(line);
  }
  const [, turn, , , , full] = normalised.split(" ");
  return { fen: normalised, side: turn === "b" ? "b" : "w", moveNumber: Number(full) || 1, played, punishment, alternatives };
}

/**
 * Better lines as stored: a list of lines. Records saved before lines existed hold single moves ([{ uci, san }]);
 * each of those reads as a line of one move.
 */
export function readLines(json: string): CheckedMove[][] {
  const parsed: unknown = JSON.parse(json);
  if (!Array.isArray(parsed)) return [];
  return parsed.map((l) => (Array.isArray(l) ? (l as CheckedMove[]) : [l as CheckedMove]));
}
