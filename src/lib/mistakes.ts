import { Chess } from "chess.js";
import type { ImportedGame } from "@/lib/chess/types";

/**
 * The Mistake Library: positions a player saves from their own games to revisit and test their memory (active
 * recall). Everything in a record is the player's own: the classification, how the opponent punishes the move and
 * the better lines are played by them, never taken from the engine or the review (the engine may only be asked to
 * check a line while saving it). The position before the move is stored in full, so the record can be shown without
 * the game.
 *
 * Moves are kept in UCI (e2e4, e7e8q), with SAN alongside for display; the API checks both against the position.
 */
export type Classification = "inaccuracy" | "mistake" | "miss" | "blunder";
export const CLASSIFICATIONS: readonly { id: Classification; label: string }[] = [
  { id: "inaccuracy", label: "Inaccuracy" },
  { id: "mistake", label: "Mistake" },
  { id: "miss", label: "Miss" },
  { id: "blunder", label: "Blunder" },
];
/** The review's own name for a classification, for its badge ("Miss" is the review's missed win). */
export const reviewClass = (c: Classification): "inaccuracy" | "mistake" | "missed-win" | "blunder" => (c === "miss" ? "missed-win" : c);
export const classificationLabel = (c: Classification) => CLASSIFICATIONS.find((x) => x.id === c)?.label ?? c;

export type RecallResult = "remembered" | "partial" | "forgot";
export const RECALL_RESULTS: readonly { id: RecallResult; label: string }[] = [
  { id: "remembered", label: "Remembered" },
  { id: "partial", label: "Partly remembered" },
  { id: "forgot", label: "Couldn't remember" },
];
export const recallLabel = (r: RecallResult) => RECALL_RESULTS.find((x) => x.id === r)?.label ?? r;

/** Better lines a player may record for one position, and moves in one line (the API's limits too). */
export const MAX_ALTERNATIVES = 8;
export const MAX_LINE_MOVES = 40;

export interface MoveRef {
  uci: string;
  san: string;
}

/** Moves played one after another. */
export type Line = MoveRef[];

/** The game's players and date, kept with the record so it still reads well if the game is deleted. */
export interface MistakeGameInfo {
  white: string;
  black: string;
  date?: string;
  result?: string;
}

export interface Revision {
  id: string;
  result: RecallResult;
  at: number;
}

export interface Mistake {
  id: string;
  gameId: string;
  /** The ply of the move played (1 = White's first move); `fen` is the position before it. */
  ply: number;
  fen: string;
  side: "w" | "b";
  moveNumber: number;
  played: MoveRef;
  /** How the opponent punishes the move played: the moves after it (empty when none was recorded). */
  punishment: Line;
  /** Better lines, each from the position (`fen`); one move is a line too. */
  alternatives: Line[];
  classification: Classification;
  game: MistakeGameInfo;
  createdAt: number;
  updatedAt: number;
  /** Oldest first. */
  revisions: Revision[];
}

/** What the player chooses when saving or editing a mistake. */
export interface MistakeInput {
  gameId: string;
  ply: number;
  fen: string;
  /** UCI. */
  played: string;
  /** UCI moves after `played`. */
  punishment: string[];
  /** Lines of UCI moves from the position, in the order the player added them. */
  alternatives: string[][];
  classification: Classification;
  game: MistakeGameInfo;
}

const ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/** A new record id: 8 characters with no look-alikes (I, L, O, 0, 1), easy to read out, such as K7F2QD9A. */
export function newRecordId(length = 8): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join("");
}

/** Play a UCI move in a position; null when it is not legal there. */
export function moveRef(fen: string, uci: string): MoveRef | null {
  return playLine(fen, [uci])?.[0] ?? null;
}

/** Play UCI moves one after another from `fen`; null when one of them is not legal where it is played. */
export function playLine(fen: string, ucis: readonly string[]): Line | null {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return null;
  }
  const out: Line = [];
  for (const uci of ucis) {
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
    try {
      const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      out.push({ uci: `${m.from}${m.to}${m.promotion ?? ""}`, san: m.san });
    } catch {
      return null;
    }
  }
  return out;
}

/** The position after playing `ucis` from `fen` (`fen` itself when the line is empty or not legal). */
export function fenAfter(fen: string, ucis: readonly string[]): string {
  const chess = new Chess(fen);
  try {
    for (const uci of ucis) chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  } catch {
    return fen;
  }
  return chess.fen();
}

/**
 * A line's moves with the move numbers written before them, from the position `fen` (where the first move is
 * played): White's moves get "6.", a first move by Black gets "5…", Black's other moves none.
 */
export function numberedMoves(fen: string, line: readonly Pick<MoveRef, "san">[]): { number: string; san: string }[] {
  const [, turn, , , , full] = fen.split(" ");
  let n = Number(full) || 1;
  let white = turn !== "b";
  return line.map((m, i) => {
    const number = white ? `${n}.` : i === 0 ? `${n}…` : "";
    if (!white) n++;
    white = !white;
    return { number, san: m.san };
  });
}

/** A line as it is written: "5… Na5 6. Bb5+ c6" or "14. Rxe6 fxe6 15. Qh5+". */
export function lineText(fen: string, line: readonly Pick<MoveRef, "san">[]): string {
  return numberedMoves(fen, line)
    .map((m) => (m.number ? `${m.number} ${m.san}` : m.san))
    .join(" ");
}

/** The input for saving the move at `ply` of a game as a mistake (alternatives and classification still to choose). */
export function mistakeDraft(game: ImportedGame, ply: number): Omit<MistakeInput, "alternatives" | "punishment" | "classification"> | null {
  const move = game.moves[ply - 1];
  if (!move) return null;
  const m = game.metadata;
  return {
    gameId: game.id,
    ply,
    fen: move.fenBefore,
    played: move.uci,
    game: { white: m.white, black: m.black, date: m.date, result: m.result },
  };
}

/**
 * Build the record for an input, checking it as the API does. A string is the reason it cannot be saved.
 * `previous` carries the id, date saved and revisions of the record being edited.
 */
export function buildMistake(input: MistakeInput, previous: Pick<Mistake, "id" | "createdAt" | "revisions"> | null, now = Date.now()): Mistake | string {
  let chess: Chess;
  try {
    chess = new Chess(input.fen);
  } catch {
    return "This position could not be read.";
  }
  const fen = chess.fen();
  const played = moveRef(fen, input.played);
  if (!played) return "The move played is not legal in this position.";
  if (input.punishment.length > MAX_LINE_MOVES) return `A line can have at most ${MAX_LINE_MOVES} moves.`;
  const punishment = playLine(fen, [played.uci, ...input.punishment])?.slice(1);
  if (!punishment) return "A move in how the opponent punishes it is not legal there.";
  const lines = input.alternatives.filter((l) => l.length > 0);
  if (lines.length === 0) return "Add at least one better move.";
  if (lines.length > MAX_ALTERNATIVES) return `Record at most ${MAX_ALTERNATIVES} better lines.`;
  const alternatives: Line[] = [];
  for (const ucis of lines) {
    if (ucis.length > MAX_LINE_MOVES) return `A line can have at most ${MAX_LINE_MOVES} moves.`;
    const line = playLine(fen, ucis);
    if (!line) return "A move in one of the better lines is not legal there.";
    if (line[0].uci === played.uci) return "A better line cannot start with the move that was played.";
    const key = lineKey(line);
    if (!alternatives.some((a) => lineKey(a) === key)) alternatives.push(line);
  }
  const [, turn, , , , full] = fen.split(" ");
  return {
    id: previous?.id ?? newRecordId(),
    gameId: input.gameId,
    ply: input.ply,
    fen,
    side: turn === "b" ? "b" : "w",
    moveNumber: Number(full) || 1,
    played,
    punishment,
    alternatives,
    classification: input.classification,
    game: input.game,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    revisions: previous?.revisions ?? [],
  };
}

/** A line's moves as one string, to compare lines. */
export const lineKey = (line: readonly Pick<MoveRef, "uci">[]) => line.map((m) => m.uci).join(" ");

/** "12." when White is to move, "12…" when Black is. */
export function moveNumberLabel(m: Pick<Mistake, "moveNumber" | "side">): string {
  return `${m.moveNumber}${m.side === "w" ? "." : "…"}`;
}

export type MistakeSort = "newest" | "oldest";

export interface MistakeFilter {
  query: string;
  classification: Classification | "all";
  sort: MistakeSort;
}

export const DEFAULT_FILTER: MistakeFilter = { query: "", classification: "all", sort: "newest" };

/**
 * Search, filter and sort the library. The search looks at the record id, the players and the date, never at the
 * moves, so typing in the search box cannot reveal an answer.
 */
export function filterMistakes(list: readonly Mistake[], f: MistakeFilter): Mistake[] {
  const q = f.query.trim().toLowerCase().replace(/^#/, "");
  const out = list.filter((m) => {
    if (f.classification !== "all" && m.classification !== f.classification) return false;
    if (!q) return true;
    return [m.id, m.game.white, m.game.black, m.game.date ?? "", m.game.date?.replace(/\./g, "-") ?? ""].some((s) => s.toLowerCase().includes(q));
  });
  return out.sort((a, b) => (f.sort === "newest" ? b.createdAt - a.createdAt : a.createdAt - b.createdAt));
}

export function lastRevision(m: Mistake): Revision | null {
  return m.revisions.length ? m.revisions[m.revisions.length - 1] : null;
}

/**
 * A record as received from the API (or damaged data): checked, and brought up to date, before it is shown; null
 * when it cannot be read. Records saved before lines existed have single better moves (each becomes a one-move line)
 * and no punishment.
 */
export function readMistake(v: unknown): Mistake | null {
  if (!v || typeof v !== "object") return null;
  const m = v as Partial<Mistake> & { alternatives?: unknown[]; punishment?: unknown };
  const ok =
    typeof m.id === "string" &&
    typeof m.gameId === "string" &&
    typeof m.fen === "string" &&
    typeof m.ply === "number" &&
    !!m.played &&
    Array.isArray(m.alternatives) &&
    CLASSIFICATIONS.some((c) => c.id === m.classification) &&
    !!m.game &&
    Array.isArray(m.revisions);
  if (!ok) return null;
  const alternatives = (m.alternatives as unknown[]).map((l) => (Array.isArray(l) ? (l as Line) : [l as MoveRef]));
  return { ...(m as Mistake), alternatives, punishment: Array.isArray(m.punishment) ? (m.punishment as Line) : [] };
}

/** The library's search, filter and sort as query parameters (empty when they are the defaults), so revision can follow the same order. */
export function filterToParams(f: MistakeFilter): Record<string, string | null> {
  return {
    q: f.query.trim() || null,
    class: f.classification === "all" ? null : f.classification,
    sort: f.sort === "newest" ? null : f.sort,
  };
}

export function filterFromParams(get: (key: string) => string | null): MistakeFilter {
  const c = get("class");
  return {
    query: get("q") ?? "",
    classification: CLASSIFICATIONS.some((x) => x.id === c) ? (c as Classification) : "all",
    sort: get("sort") === "oldest" ? "oldest" : "newest",
  };
}

/** A link to revise `id`, keeping the library's search, filter and sort. */
export function reviseHref(id: string, f: MistakeFilter): string {
  const params = new URLSearchParams({ id });
  for (const [k, v] of Object.entries(filterToParams(f))) if (v) params.set(k, v);
  return `/mistakes/revise?${params.toString()}`;
}

/** A date for display, such as 10 Dec 2026. */
export const formatDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
