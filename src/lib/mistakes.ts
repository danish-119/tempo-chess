import { Chess } from "chess.js";
import type { ImportedGame } from "@/lib/chess/types";

/**
 * The Mistake Library: positions a player saves from their own games to revisit and test their memory (active
 * recall). Everything in a record is the player's own: the classification and the better moves are chosen by them,
 * never taken from the engine or the review. The position before the move is stored in full, so the record can be
 * shown without the game.
 *
 * Moves are kept in UCI (e2e4, e7e8q), with SAN alongside for display; the API checks both against the position.
 */
export type Classification = "inaccuracy" | "mistake" | "blunder";
export const CLASSIFICATIONS: readonly { id: Classification; label: string }[] = [
  { id: "inaccuracy", label: "Inaccuracy" },
  { id: "mistake", label: "Mistake" },
  { id: "blunder", label: "Blunder" },
];
export const classificationLabel = (c: Classification) => CLASSIFICATIONS.find((x) => x.id === c)?.label ?? c;

export type RecallResult = "remembered" | "partial" | "forgot";
export const RECALL_RESULTS: readonly { id: RecallResult; label: string }[] = [
  { id: "remembered", label: "Remembered" },
  { id: "partial", label: "Partly remembered" },
  { id: "forgot", label: "Couldn't remember" },
];
export const recallLabel = (r: RecallResult) => RECALL_RESULTS.find((x) => x.id === r)?.label ?? r;

/** Better moves a player may record for one position (the API's limit too). */
export const MAX_ALTERNATIVES = 8;

export interface MoveRef {
  uci: string;
  san: string;
}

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
  alternatives: MoveRef[];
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
  /** UCI, in the order the player added them. */
  alternatives: string[];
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
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  try {
    const m = new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return { uci: `${m.from}${m.to}${m.promotion ?? ""}`, san: m.san };
  } catch {
    return null;
  }
}

/** The input for saving the move at `ply` of a game as a mistake (alternatives and classification still to choose). */
export function mistakeDraft(game: ImportedGame, ply: number): Omit<MistakeInput, "alternatives" | "classification"> | null {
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
  if (input.alternatives.length === 0) return "Add at least one better move.";
  if (input.alternatives.length > MAX_ALTERNATIVES) return `Record at most ${MAX_ALTERNATIVES} better moves.`;
  const alternatives: MoveRef[] = [];
  for (const uci of input.alternatives) {
    const alt = moveRef(fen, uci);
    if (!alt) return "One of the better moves is not legal in this position.";
    if (alt.uci === played.uci) return "A better move cannot be the move that was played.";
    if (!alternatives.some((a) => a.uci === alt.uci)) alternatives.push(alt);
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
    alternatives,
    classification: input.classification,
    game: input.game,
    createdAt: previous?.createdAt ?? now,
    updatedAt: now,
    revisions: previous?.revisions ?? [],
  };
}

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

/** A record as received from the API (or damaged data), checked before it is shown. */
export function isMistake(v: unknown): v is Mistake {
  if (!v || typeof v !== "object") return false;
  const m = v as Partial<Mistake>;
  return (
    typeof m.id === "string" &&
    typeof m.gameId === "string" &&
    typeof m.fen === "string" &&
    typeof m.ply === "number" &&
    !!m.played &&
    Array.isArray(m.alternatives) &&
    CLASSIFICATIONS.some((c) => c.id === m.classification) &&
    !!m.game &&
    Array.isArray(m.revisions)
  );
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
