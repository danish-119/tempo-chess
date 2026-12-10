"use client";

import { Chess } from "chess.js";
import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { Board, type BoardArrow } from "@/components/board/Board";
import { Dialog } from "@/components/ui/Dialog";
import { Alert, Button, cx, inputClass } from "@/components/ui/primitives";
import { useBoardOrientation } from "@/hooks/useBoardOrientation";
import { parseUci } from "@/lib/chess/line";
import { orientationFor } from "@/lib/orientation";
import {
  CLASSIFICATIONS,
  type Classification,
  MAX_ALTERNATIVES,
  type Mistake,
  type MistakeInput,
  type MoveRef,
  moveNumberLabel,
  moveRef,
} from "@/lib/mistakes";
import { StorageError, saveMistake } from "@/lib/storage/db";

/** The position and move being saved: a draft from the game, or the saved record being edited. */
export type MistakeTarget = Omit<MistakeInput, "alternatives" | "classification">;

/**
 * Save a position to the Mistake Library, or change a saved one. The player records better moves by playing them on
 * the board (or typing them) and picks their own classification. Nothing is filled in from the engine: this is the
 * player's own record of what they should remember.
 */
export function MistakeEditor({
  open,
  onClose,
  target,
  existing,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  target: MistakeTarget;
  /** The record for this position, when it is already saved. */
  existing: Mistake | null;
  onSaved: (m: Mistake) => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={existing ? "Edit saved mistake" : "Save as mistake"}>
      {/* Mounted only while open, so it starts from the saved record (or empty) every time. */}
      {open ? <EditorForm target={target} existing={existing} onSaved={onSaved} onCancel={onClose} /> : null}
    </Dialog>
  );
}

function EditorForm({ target, existing, onSaved, onCancel }: { target: MistakeTarget; existing: Mistake | null; onSaved: (m: Mistake) => void; onCancel: () => void }) {
  const fen = target.fen;
  const played = useMemo(() => moveRef(fen, target.played), [fen, target.played]);
  const side = useMemo(() => (new Chess(fen).turn() === "b" ? "b" : "w"), [fen]);
  const moveNumber = Number(fen.split(" ")[5]) || 1;
  const { orientation, flip } = useBoardOrientation(orientationFor(side), { followPreference: false });

  const [alternatives, setAlternatives] = useState<MoveRef[]>(existing?.alternatives ?? []);
  const [classification, setClassification] = useState<Classification | null>(existing?.classification ?? null);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  /** Record a better move; true when it was added. */
  const add = (uci: string): boolean => {
    const move = moveRef(fen, uci);
    if (!move) return false;
    if (move.uci === played?.uci) {
      setError(`${move.san} is the move that was played. Add a move you would rather have played.`);
      return false;
    }
    if (alternatives.some((a) => a.uci === move.uci)) {
      setError(`${move.san} is already listed.`);
      return false;
    }
    if (alternatives.length >= MAX_ALTERNATIVES) {
      setError(`You can record up to ${MAX_ALTERNATIVES} better moves.`);
      return false;
    }
    setAlternatives((a) => [...a, move]);
    setError(null);
    return true;
  };
  // The board stays on the saved position: a move made on it is recorded, not played.
  const onBoardMove = (uci: string) => {
    add(uci);
    return false;
  };

  const addTyped = (e: React.FormEvent) => {
    e.preventDefault();
    const text = typed.trim();
    if (!text) return;
    try {
      const m = new Chess(fen).move(text);
      if (add(`${m.from}${m.to}${m.promotion ?? ""}`)) setTyped("");
    } catch {
      setError(`"${text}" is not a legal move here.`);
    }
  };

  const arrows = useMemo<BoardArrow[]>(() => {
    const out: BoardArrow[] = [];
    const p = played ? parseUci(played.uci) : null;
    if (p) out.push({ from: p.from, to: p.to, kind: "played" });
    for (const a of alternatives) {
      const q = parseUci(a.uci);
      if (q) out.push({ from: q.from, to: q.to, kind: "alt" });
    }
    return out;
  }, [played, alternatives]);

  const save = async () => {
    if (!classification || alternatives.length === 0) return;
    setSaving(true);
    setError(null);
    try {
      const saved = await saveMistake({ ...target, alternatives: alternatives.map((a) => a.uci), classification }, existing?.id);
      onSaved(saved);
    } catch (err) {
      setError(err instanceof StorageError ? err.message : "Could not save. Please try again.");
      setSaving(false);
    }
  };

  if (!played) return <Alert tone="error">This move could not be read from the game.</Alert>;

  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="mx-auto w-full max-w-[340px]">
        <Board
          fen={fen}
          orientation={orientation}
          arrows={arrows}
          arrowsAlways
          onMove={onBoardMove}
          id="tempo-mistake-editor"
          ariaLabel="Position before the move. Play a better move to add it"
        />
        <div className="mt-1 flex items-center justify-between text-xs text-ink-3">
          <span>
            Move {moveNumberLabel({ moveNumber, side })} · {side === "w" ? "White" : "Black"} to move
          </span>
          <button type="button" onClick={flip} className="rounded px-1.5 py-0.5 hover:bg-surface-2 hover:text-ink">
            Flip board
          </button>
        </div>
      </div>

      <div className="space-y-4">
        <p className="text-sm">
          Played: <span className="font-mono font-semibold">{played.san}</span>
          <span className="ml-1.5 inline-block size-2.5 rounded-full align-middle" style={{ background: "var(--arrow-played)" }} aria-hidden />
        </p>

        <section aria-labelledby="alt-h" className="space-y-2">
          <h3 id="alt-h" className="text-sm font-medium">Better moves</h3>
          <p className="text-xs text-ink-3">Play them on the board, or type them.</p>
          {alternatives.length ? (
            <ul className="flex flex-wrap gap-1.5" aria-label="Better moves">
              {alternatives.map((a) => (
                <li key={a.uci} className="inline-flex h-8 items-center gap-1 rounded-full border border-border bg-surface pl-3 pr-1 font-mono text-sm">
                  {a.san}
                  <button
                    type="button"
                    onClick={() => setAlternatives((list) => list.filter((x) => x.uci !== a.uci))}
                    aria-label={`Remove ${a.san}`}
                    className="inline-flex size-6 items-center justify-center rounded-full text-ink-3 hover:bg-surface-2 hover:text-ink"
                  >
                    <X className="size-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <form onSubmit={addTyped} className="flex gap-2">
            <label htmlFor="mistake-alt" className="sr-only">Type a better move</label>
            <input
              id="mistake-alt"
              className={cx(inputClass, "h-9 font-mono")}
              placeholder="e.g. Nf3"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
            <Button type="submit" size="sm" className="h-9">Add</Button>
          </form>
        </section>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">How bad was it?</legend>
          <div className="flex flex-wrap gap-1.5">
            {CLASSIFICATIONS.map((c) => (
              <label key={c.id} className="cursor-pointer">
                <input
                  type="radio"
                  name="mistake-classification"
                  className="peer sr-only"
                  checked={classification === c.id}
                  onChange={() => setClassification(c.id)}
                />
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
          <Button variant="primary" onClick={() => void save()} loading={saving} disabled={!classification || alternatives.length === 0}>
            {existing ? "Save changes" : "Save to Mistake Library"}
          </Button>
          <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        </div>
        {!classification || alternatives.length === 0 ? (
          <p className="text-xs text-ink-3">Add at least one better move and choose how bad it was.</p>
        ) : null}
      </div>
    </div>
  );
}
