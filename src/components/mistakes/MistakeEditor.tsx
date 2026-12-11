"use client";

import { Chess } from "chess.js";
import { Fragment, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft, Cpu, Plus, Undo2, X } from "lucide-react";
import { Board, type BoardArrow } from "@/components/board/Board";
import { useSettings } from "@/components/providers/SettingsProvider";
import { Dialog } from "@/components/ui/Dialog";
import { Alert, Button, IconButton, cx, inputClass } from "@/components/ui/primitives";
import { useBoardOrientation } from "@/hooks/useBoardOrientation";
import { useEngine } from "@/hooks/useEngine";
import { useLiveAnalysis } from "@/hooks/useLiveAnalysis";
import { parseUci } from "@/lib/chess/line";
import type { Score } from "@/lib/engine/score";
import { orientationFor } from "@/lib/orientation";
import {
  CLASSIFICATIONS,
  type Classification,
  type Line,
  MAX_ALTERNATIVES,
  MAX_LINE_MOVES,
  type Mistake,
  type MistakeInput,
  fenAfter,
  lineKey,
  moveNumberLabel,
  moveRef,
  numberedMoves,
} from "@/lib/mistakes";
import { StorageError, saveMistake } from "@/lib/storage/db";

/** The position and move being saved: a draft from the game, or the saved record being edited. */
export type MistakeTarget = Omit<MistakeInput, "alternatives" | "punishment" | "classification">;

/**
 * Save a position to the Mistake Library, or change a saved one. The player plays out, on the board, how the
 * opponent punishes the move and one or more better lines, and picks their own classification. The engine can be
 * asked to evaluate the board while they do, to check a line before saving it; nothing it says is saved.
 */
export function MistakeEditor({
  open,
  onClose,
  target,
  existing,
  onSaved,
  engineBusy = false,
}: {
  open: boolean;
  onClose: () => void;
  target: MistakeTarget;
  /** The record for this position, when it is already saved. */
  existing: Mistake | null;
  onSaved: (m: Mistake) => void;
  /** The engine is reviewing the game, so it cannot check lines until it finishes. */
  engineBusy?: boolean;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={existing ? "Edit saved mistake" : "Save as mistake"} size="xl">
      {/* Mounted only while open, so it starts from the saved record (or empty) every time. */}
      {open ? <EditorForm target={target} existing={existing} onSaved={onSaved} onCancel={onClose} engineBusy={engineBusy} /> : null}
    </Dialog>
  );
}

/** The line being played on the board: the punishment, a saved better line, or a new better line not started yet. */
type Active = { kind: "punish" } | { kind: "better"; index: number } | { kind: "new" };

function EditorForm({
  target,
  existing,
  onSaved,
  onCancel,
  engineBusy,
}: {
  target: MistakeTarget;
  existing: Mistake | null;
  onSaved: (m: Mistake) => void;
  onCancel: () => void;
  engineBusy: boolean;
}) {
  const fen = target.fen;
  const played = useMemo(() => moveRef(fen, target.played), [fen, target.played]);
  const side = useMemo(() => (new Chess(fen).turn() === "b" ? "b" : "w"), [fen]);
  const moveNumber = Number(fen.split(" ")[5]) || 1;
  const afterPlayed = useMemo(() => (played ? fenAfter(fen, [played.uci]) : fen), [fen, played]);
  const { orientation, flip } = useBoardOrientation(orientationFor(side), { followPreference: false });

  const [punishment, setPunishment] = useState<Line>(existing?.punishment ?? []);
  const [lines, setLines] = useState<Line[]>(existing?.alternatives ?? []);
  const [active, setActive] = useState<Active>(existing?.alternatives.length ? { kind: "better", index: 0 } : { kind: "new" });
  /** How many moves of the active line are shown on the board. */
  const [cursor, setCursor] = useState(existing?.alternatives.length ? existing.alternatives[0].length : 0);
  const [classification, setClassification] = useState<Classification | null>(existing?.classification ?? null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const activeLine: Line = active.kind === "punish" ? punishment : active.kind === "better" ? (lines[active.index] ?? []) : [];
  const lineStart = active.kind === "punish" ? afterPlayed : fen;
  const shownMoves = activeLine.slice(0, cursor);
  const boardFen = useMemo(() => fenAfter(lineStart, shownMoves.map((m) => m.uci)), [lineStart, shownMoves]);

  const go = (a: Active, at: number) => {
    setActive(a);
    setCursor(at);
    setError(null);
  };

  /** Play a move on the board (or typed) at the shown position; true when it was taken. */
  const play = (uci: string): boolean => {
    const move = moveRef(boardFen, uci);
    if (!move || !played) return false;
    setError(null);
    if (active.kind === "new") {
      // Playing the move from the game starts (or goes to) how the opponent punishes it.
      if (move.uci === played.uci) {
        go({ kind: "punish" }, punishment.length);
        return true;
      }
      if (lines.length >= MAX_ALTERNATIVES) {
        setError(`You can record up to ${MAX_ALTERNATIVES} better lines.`);
        return false;
      }
      setLines((l) => [...l, [move]]);
      go({ kind: "better", index: lines.length }, 1);
      return true;
    }
    if (active.kind === "better" && cursor === 0 && move.uci === played.uci) {
      setError(`${move.san} is the move that was played. A better line starts with another move.`);
      return false;
    }
    if (cursor >= MAX_LINE_MOVES) {
      setError(`A line can have at most ${MAX_LINE_MOVES} moves.`);
      return false;
    }
    // Playing in the middle of a line replaces the rest of it.
    const next = [...activeLine.slice(0, cursor), move];
    if (active.kind === "punish") setPunishment(next);
    else setLines((l) => l.map((x, i) => (i === active.index ? next : x)));
    setCursor(cursor + 1);
    return true;
  };

  const addTyped = (e: React.FormEvent) => {
    e.preventDefault();
    const text = typed.trim();
    if (!text) return;
    try {
      const m = new Chess(boardFen).move(text);
      if (play(`${m.from}${m.to}${m.promotion ?? ""}`)) setTyped("");
    } catch {
      setError(`"${text}" is not a legal move here.`);
    }
  };

  /** Take back the last move shown (and everything after it). */
  const undo = () => {
    if (active.kind === "new" || cursor === 0) return;
    const next = activeLine.slice(0, cursor - 1);
    if (active.kind === "punish") setPunishment(next);
    else if (next.length === 0) {
      setLines((l) => l.filter((_, i) => i !== active.index));
      return go({ kind: "new" }, 0);
    } else setLines((l) => l.map((x, i) => (i === active.index ? next : x)));
    setCursor(cursor - 1);
  };

  const removeLine = (index: number) => {
    setLines((l) => l.filter((_, i) => i !== index));
    if (active.kind === "better") {
      if (active.index === index) go({ kind: "new" }, 0);
      else if (active.index > index) setActive({ kind: "better", index: active.index - 1 });
    }
  };

  const clearPunishment = () => {
    setPunishment([]);
    if (active.kind === "punish") setCursor(0);
  };

  const arrows = useMemo<BoardArrow[]>(() => {
    // On the saved position: the move played, and the first move of each better line.
    if (active.kind === "punish" || cursor > 0 || !played) return [];
    const out: BoardArrow[] = [];
    const add = (uci: string, kind: BoardArrow["kind"]) => {
      const p = parseUci(uci);
      if (p) out.push({ from: p.from, to: p.to, kind });
    };
    add(played.uci, "played");
    for (const l of lines) if (l[0]) add(l[0].uci, "alt");
    return out;
  }, [active.kind, cursor, played, lines]);

  const lastMove = active.kind === "punish" ? parseUci(cursor > 0 ? activeLine[cursor - 1].uci : (played?.uci ?? "")) : cursor > 0 ? parseUci(activeLine[cursor - 1].uci) : null;

  const duplicate = lines.some((l, i) => lines.findIndex((x) => lineKey(x) === lineKey(l)) !== i);
  const canSave = !!classification && lines.length > 0 && !duplicate;

  const save = async () => {
    if (!classification || !canSave) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveMistake(
        { ...target, punishment: punishment.map((m) => m.uci), alternatives: lines.map((l) => l.map((m) => m.uci)), classification },
        existing?.id,
      );
      onSaved(saved);
    } catch (err) {
      setError(err instanceof StorageError ? err.message : "Could not save. Please try again.");
      setSaving(false);
    }
  };

  if (!played) return <Alert tone="error">This move could not be read from the game.</Alert>;

  const sideName = side === "w" ? "White" : "Black";
  const status =
    active.kind === "punish"
      ? "Play how the opponent punishes it."
      : active.kind === "better"
        ? `Better line ${active.index + 1}: play on, or go back to change it.`
        : `Play a better move for ${sideName}, or play ${played.san} to show how it is punished.`;

  return (
    <div className="grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="mx-auto w-full max-w-[400px] space-y-2">
        <Board
          fen={boardFen}
          orientation={orientation}
          arrows={arrows}
          arrowsAlways
          lastMove={lastMove}
          onMove={play}
          id="tempo-mistake-editor"
          ariaLabel={`${status} Board`}
        />
        <div className="flex items-center justify-between gap-1">
          <div className="flex items-center">
            <IconButton label="Back to the start of the line" onClick={() => setCursor(0)} disabled={cursor === 0} className="size-9">
              <ChevronsLeft className="size-4" aria-hidden />
            </IconButton>
            <IconButton label="One move back" onClick={() => setCursor((c) => Math.max(0, c - 1))} disabled={cursor === 0} className="size-9">
              <ChevronLeft className="size-4" aria-hidden />
            </IconButton>
            <IconButton label="One move forward" onClick={() => setCursor((c) => Math.min(activeLine.length, c + 1))} disabled={cursor >= activeLine.length} className="size-9">
              <ChevronRight className="size-4" aria-hidden />
            </IconButton>
            <IconButton label="Take back the last move" onClick={undo} disabled={active.kind === "new" || cursor === 0} className="size-9">
              <Undo2 className="size-4" aria-hidden />
            </IconButton>
          </div>
          <button type="button" onClick={flip} className="rounded px-1.5 py-0.5 text-xs text-ink-3 hover:bg-surface-2 hover:text-ink">
            Flip board
          </button>
        </div>
        <p className="text-sm text-ink-2" aria-live="polite">
          {status}
        </p>
        <form onSubmit={addTyped} className="flex gap-2">
          <label htmlFor="mistake-move" className="sr-only">
            Type a move
          </label>
          <input
            id="mistake-move"
            className={cx(inputClass, "h-9 font-mono")}
            placeholder="Or type a move, e.g. Nf3"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoComplete="off"
            spellCheck={false}
          />
          <Button type="submit" size="sm" className="h-9">
            Play
          </Button>
        </form>
        <EngineCheck fen={boardFen} busy={engineBusy} />
      </div>

      <div className="space-y-4">
        <p className="text-sm text-ink-2">
          Move {moveNumberLabel({ moveNumber, side })} · {sideName} to move · played{" "}
          <span className="font-mono font-semibold text-ink">{played.san}</span>
          <span className="ml-1.5 inline-block size-2.5 rounded-full align-middle" style={{ background: "var(--arrow-played)" }} aria-hidden />
        </p>

        <section aria-labelledby="punish-h" className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 id="punish-h" className="text-sm font-medium">
              How the opponent punishes it <span className="font-normal text-ink-3">(optional)</span>
            </h3>
            {punishment.length ? (
              <button type="button" onClick={clearPunishment} className="text-xs text-ink-3 hover:text-bad">
                Clear
              </button>
            ) : null}
          </div>
          <LineRow
            label="How the opponent punishes it"
            start={fen}
            line={[played, ...punishment]}
            selected={active.kind === "punish"}
            // The move played is the first one shown; the punishment's moves follow it.
            cursor={active.kind === "punish" ? cursor + 1 : null}
            onPick={(i) => go({ kind: "punish" }, Math.max(0, i))}
            empty={active.kind === "punish" ? "Now play the opponent's reply on the board." : "Not recorded."}
            onOpen={() => go({ kind: "punish" }, punishment.length)}
            openLabel={punishment.length ? "Edit" : "Play it out"}
          />
        </section>

        <section aria-labelledby="better-h" className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <h3 id="better-h" className="text-sm font-medium">
              Better lines <span className="font-normal text-ink-3">(one move is fine)</span>
            </h3>
            {lines.length < MAX_ALTERNATIVES ? (
              <Button size="sm" variant="ghost" onClick={() => go({ kind: "new" }, 0)} aria-pressed={active.kind === "new"}>
                <Plus className="size-4" aria-hidden /> New line
              </Button>
            ) : null}
          </div>
          {lines.length ? (
            <ol className="space-y-1.5" aria-label="Better lines">
              {lines.map((l, i) => (
                <li key={i}>
                  <LineRow
                    label={`Better line ${i + 1}`}
                    start={fen}
                    line={l}
                    selected={active.kind === "better" && active.index === i}
                    cursor={active.kind === "better" && active.index === i ? cursor : null}
                    onPick={(at) => go({ kind: "better", index: i }, at)}
                    onRemove={() => removeLine(i)}
                  />
                </li>
              ))}
            </ol>
          ) : (
            <p className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-ink-3">Play a better move on the board to start a line.</p>
          )}
          {duplicate ? <p className="text-xs text-bad">Two of the lines are the same. Remove one.</p> : null}
        </section>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">What kind of mistake?</legend>
          <div className="flex flex-wrap gap-1.5">
            {CLASSIFICATIONS.map((c) => (
              <label key={c.id} className="cursor-pointer">
                <input type="radio" name="mistake-classification" className="peer sr-only" checked={classification === c.id} onChange={() => setClassification(c.id)} />
                <span className="inline-flex h-8 items-center rounded-full border border-border px-3 text-sm font-medium text-ink-2 peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                  {c.label}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {error ? (
          <p className="text-sm text-bad" role="alert">
            {error}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-2 pt-1">
          <Button variant="primary" onClick={() => void save()} loading={saving} disabled={!canSave}>
            {existing ? "Save changes" : "Save to Mistake Library"}
          </Button>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        </div>
        {!classification || lines.length === 0 ? <p className="text-xs text-ink-3">Add at least one better line and choose what kind of mistake it was.</p> : null}
      </div>
    </div>
  );
}

/** One line as written, each move a button that shows the board after it. */
function LineRow({
  label,
  start,
  line,
  selected,
  cursor,
  onPick,
  onRemove,
  empty,
  onOpen,
  openLabel,
}: {
  label: string;
  /** The position the line starts from. */
  start: string;
  line: Line;
  selected: boolean;
  /** How many of the line's moves the board shows, when this line is on the board. */
  cursor: number | null;
  /** Show the board after `count` moves of the line. */
  onPick: (count: number) => void;
  onRemove?: () => void;
  /** Shown when the line has nothing after its first move (the punishment row). */
  empty?: string;
  onOpen?: () => void;
  openLabel?: string;
}) {
  const moves = numberedMoves(start, line);
  // The punishment row starts with the move played, which is not part of the punishment itself.
  const offset = onOpen ? 1 : 0;
  return (
    <div
      className={cx("flex items-start gap-2 rounded-lg border px-2.5 py-1.5", selected ? "border-accent bg-accent-soft/50" : "border-border")}
      aria-label={label}
      role="group"
    >
      <p className="min-w-0 flex-1 font-mono text-sm leading-7">
        {moves.map((m, i) => (
          <Fragment key={i}>
            {i > 0 ? " " : null}
            <span className="whitespace-nowrap">
              {m.number ? <span className="text-ink-3">{m.number} </span> : null}
              <button
                type="button"
                onClick={() => onPick(i + 1 - offset)}
                className={cx("rounded px-0.5", cursor === i + 1 ? "bg-accent text-accent-ink" : "hover:bg-surface-2", offset === 1 && i === 0 && "text-ink-3")}
                aria-label={`${label}: show the board after ${m.san}`}
              >
                {m.san}
              </button>
            </span>
          </Fragment>
        ))}
        {empty && line.length <= offset ? <span className="ml-2 font-sans text-ink-3">{empty}</span> : null}
      </p>
      {onOpen ? (
        <Button size="sm" variant="ghost" onClick={onOpen} className="shrink-0">
          {openLabel}
        </Button>
      ) : null}
      {onRemove ? (
        <IconButton label={`Remove ${label.toLowerCase()}`} onClick={onRemove} className="size-7 shrink-0">
          <X className="size-3.5" aria-hidden />
        </IconButton>
      ) : null}
    </div>
  );
}

/** "White is better by 1.4", "Black mates in 3", "About equal": an evaluation in words, from White's point of view. */
function scoreText(score: Score): string {
  if (score.kind === "mate") {
    if (score.value === 0) return "Checkmate";
    return `${score.value > 0 ? "White" : "Black"} mates in ${Math.abs(score.value)}`;
  }
  const pawns = score.value / 100;
  if (Math.abs(pawns) < 0.3) return "About equal";
  return `${pawns > 0 ? "White" : "Black"} is better by ${Math.abs(pawns).toFixed(1)}`;
}

/**
 * Ask the engine about the position on the board, to check a line before saving it. Only while saving, only when
 * asked, and never saved with the record. Its best move is not shown: the lines stay the player's own.
 */
function EngineCheck({ fen, busy }: { fen: string; busy: boolean }) {
  const { settings } = useSettings();
  const engine = useEngine();
  const [on, setOn] = useState(false);
  const instance = engine.status.state === "ready" ? engine.status.engine : null;
  const live = useLiveAnalysis(instance, fen, on && !busy, { depth: Math.max(18, settings.liveDepth), multiPv: 1, pauseWhenHidden: settings.pauseWhenHidden });
  const top = live.snapshot?.lines[0] ?? null;
  const over = new Chess(fen).isGameOver();

  return (
    <div className="rounded-lg border border-border px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Cpu className="size-4 text-ink-3" aria-hidden /> Check with the engine
        </span>
        <Button
          size="sm"
          variant={on ? "primary" : "secondary"}
          aria-pressed={on}
          disabled={busy}
          onClick={() => {
            if (!on && engine.status.state === "idle") void engine.load();
            setOn(!on);
          }}
        >
          {on ? "On" : "Off"}
        </Button>
      </div>
      {busy ? (
        <p className="mt-1 text-xs text-ink-3">Available when the game review has finished.</p>
      ) : on ? (
        <p className="mt-1 text-sm" aria-live="polite" data-testid="engine-check">
          {engine.status.state === "error" ? (
            <span className="text-bad">{engine.status.message}</span>
          ) : over ? (
            <span className="text-ink-2">The game is over in this position.</span>
          ) : top ? (
            <>
              <span className="font-semibold">{scoreText(top.score)}</span> <span className="text-xs text-ink-3">· here on the board · depth {top.depth}</span>
            </>
          ) : (
            <span className="text-ink-3">Thinking…</span>
          )}
        </p>
      ) : (
        <p className="mt-1 text-xs text-ink-3">Shows how good the position on the board is, to check a line before you save it. Nothing from the engine is saved.</p>
      )}
    </div>
  );
}
