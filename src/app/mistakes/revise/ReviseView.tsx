"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Eye, FlipVertical2, Pause, Play, RotateCcw, X } from "lucide-react";
import { MoveClassBadge } from "@/components/analysis/MoveClassBadge";
import { Board, type BoardArrow } from "@/components/board/Board";
import { useAccount } from "@/components/providers/AccountProvider";
import { Alert, Button, ButtonLink, IconButton, cx } from "@/components/ui/primitives";
import { BoardPageSkeleton } from "@/components/ui/Skeleton";
import { useBoardOrientation } from "@/hooks/useBoardOrientation";
import { parseUci } from "@/lib/chess/line";
import {
  type Line,
  type Mistake,
  type MistakeFilter,
  RECALL_RESULTS,
  type RecallResult,
  filterFromParams,
  filterMistakes,
  filterToParams,
  fenAfter,
  formatDay,
  lineText,
  moveNumberLabel,
  moveRef,
  numberedMoves,
  recallLabel,
  reviewClass,
  reviseHref,
} from "@/lib/mistakes";
import { orientationFor } from "@/lib/orientation";
import { StorageError, listGames, listMistakes, recordRevision } from "@/lib/storage/db";

type Load = { status: "loading" } | { status: "ready"; list: Mistake[]; gameIds: Set<string> } | { status: "error"; message: string };

/** Route-level component: finds ?id= in the player's library, and the order to go on in (the library's filter). */
export function ReviseView() {
  const params = useSearchParams();
  const account = useAccount();
  const id = params.get("id") ?? "";
  const filter = useMemo(() => filterFromParams((k) => params.get(k)), [params]);
  const [load, setLoad] = useState<Load>({ status: "loading" });

  useEffect(() => {
    if (account.status === "loading") return;
    let alive = true;
    Promise.all([listMistakes(), listGames()]).then(
      ([list, games]) => alive && setLoad({ status: "ready", list, gameIds: new Set(games.map((g) => g.id)) }),
      (err: unknown) => alive && setLoad({ status: "error", message: err instanceof StorageError ? err.message : "Could not load your Mistake Library." }),
    );
    return () => {
      alive = false;
    };
  }, [account.status]);

  if (load.status === "loading") return <BoardPageSkeleton label="Loading the position…" className="mx-auto max-w-6xl px-4 py-4" />;
  const mistake = load.status === "ready" ? load.list.find((m) => m.id === id) : undefined;
  if (load.status === "error" || !mistake) {
    return (
      <div className="mx-auto max-w-xl px-4 py-10">
        <Alert tone="error" title="Mistake not found" action={<ButtonLink href="/mistakes" variant="primary">Open your Mistake Library</ButtonLink>}>
          {load.status === "error" ? load.message : "This position is not in your Mistake Library. It may have been deleted, or saved in another account."}
        </Alert>
      </div>
    );
  }
  // In the library's order (with its search and filter), the record after this one.
  const order = filterMistakes(load.list, filter);
  const at = order.findIndex((m) => m.id === mistake.id);
  const next = at >= 0 ? (order[at + 1] ?? null) : null;
  // Keyed by id: every mistake starts with nothing revealed.
  return <Revise key={mistake.id} mistake={mistake} hasGame={load.status === "ready" && load.gameIds.has(mistake.gameId)} next={next} position={at >= 0 ? { at: at + 1, of: order.length } : null} filter={filter} />;
}

type Reveal = "classification" | "played" | "alternatives";

/** What the board shows: moves the player is trying from the saved position, or a step of a revealed line. */
type View = { kind: "try"; moves: Line } | { kind: "line"; which: "punish" | number; at: number };

/**
 * Revising one saved mistake, for active recall. At first only the position, whose turn it is and the move number
 * are shown: no classification, no moves, no engine. The player may play out moves on the board (nothing judges them
 * until they choose to look), reveal each saved answer on its own (the move played with how it is punished, and the
 * better lines), step through a revealed line on the board, and then record how well they remembered.
 */
function Revise({ mistake, hasGame, next, position, filter }: { mistake: Mistake; hasGame: boolean; next: Mistake | null; position: { at: number; of: number } | null; filter: MistakeFilter }) {
  const router = useRouter();
  const { orientation, flip } = useBoardOrientation(orientationFor(mistake.side), { followPreference: false });
  const [revealed, setRevealed] = useState<Set<Reveal>>(new Set());
  const [view, setView] = useState<View>({ kind: "try", moves: [] });
  const [revisions, setRevisions] = useState(mistake.revisions);
  const [recorded, setRecorded] = useState<RecallResult | null>(null);
  const [saving, setSaving] = useState<RecallResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reveal = (r: Reveal) => setRevealed((s) => new Set(s).add(r));
  const shown = (r: Reveal) => revealed.has(r);
  const libraryHref = useMemo(() => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(filterToParams(filter))) if (v) q.set(k, v);
    return `/mistakes${q.size ? `?${q.toString()}` : ""}`;
  }, [filter]);

  const punishLine: Line = useMemo(() => [mistake.played, ...mistake.punishment], [mistake]);
  /** The moves the board has played from the saved position. */
  const boardMoves: Line =
    view.kind === "try" ? view.moves : (view.which === "punish" ? punishLine : (mistake.alternatives[view.which] ?? [])).slice(0, view.at);
  const boardFen = useMemo(() => fenAfter(mistake.fen, boardMoves.map((m) => m.uci)), [mistake.fen, boardMoves]);
  const last = boardMoves.length ? parseUci(boardMoves[boardMoves.length - 1].uci) : null;

  const onTry = (uci: string): boolean => {
    if (view.kind !== "try") return false;
    const move = moveRef(boardFen, uci);
    if (!move) return false;
    setView({ kind: "try", moves: [...view.moves, move] });
    return true;
  };

  // The saved answers are drawn only once revealed, and only on the saved position.
  const arrows = useMemo<BoardArrow[]>(() => {
    if (boardMoves.length) return [];
    const out: BoardArrow[] = [];
    const add = (uci: string, kind: BoardArrow["kind"]) => {
      const p = parseUci(uci);
      if (p) out.push({ from: p.from, to: p.to, kind });
    };
    if (revealed.has("played")) add(mistake.played.uci, "played");
    if (revealed.has("alternatives")) for (const l of mistake.alternatives) if (l[0]) add(l[0].uci, "alt");
    return out;
  }, [boardMoves.length, revealed, mistake]);

  const record = async (result: RecallResult) => {
    setSaving(result);
    setError(null);
    try {
      const r = await recordRevision(mistake.id, result);
      setRevisions((list) => [...list, r]);
      setRecorded(result);
    } catch (err) {
      setError(err instanceof StorageError ? err.message : "Could not record it. Please try again.");
    } finally {
      setSaving(null);
    }
  };

  const tried = view.kind === "try" && view.moves.length ? view.moves : null;
  const triedVerdict = tried && shown("alternatives") ? mistake.alternatives.some((l) => l[0]?.uci === tried[0].uci) : null;
  const sideName = mistake.side === "w" ? "White" : "Black";
  const lineOf = (which: "punish" | number): Line => (which === "punish" ? punishLine : (mistake.alternatives[which] ?? []));
  const lineLength = view.kind === "line" ? lineOf(view.which).length : 0;
  const lineName = (which: "punish" | number) => (which === "punish" ? "How it is punished" : `Better line ${which + 1}`);

  // Playing a line: the board steps forward on its own, a move a second, until the end or until paused.
  const [playing, setPlaying] = useState(false);
  const atEnd = view.kind === "line" && view.at >= lineLength;
  useEffect(() => {
    if (!playing || view.kind !== "line" || view.at >= lineLength) return;
    const t = setTimeout(
      () => {
        setView({ ...view, at: view.at + 1 });
        if (view.at + 1 >= lineLength) setPlaying(false);
      },
      view.at === 0 ? 600 : 1000,
    );
    return () => clearTimeout(t);
  }, [playing, view, lineLength]);

  /** Show a line on the board from the saved position and play it through. */
  const playLine = (which: "punish" | number) => {
    setView({ kind: "line", which, at: 0 });
    setPlaying(true);
  };
  const step = (at: number) => {
    if (view.kind !== "line") return;
    setPlaying(false);
    setView({ ...view, at: Math.max(0, Math.min(lineLength, at)) });
  };
  const closeLine = () => {
    setPlaying(false);
    setView({ kind: "try", moves: [] });
  };

  // The arrow keys step through the line on the board.
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
      if (view.kind !== "line") return;
      if (e.key === "ArrowRight") stepRef.current(view.at + 1);
      else if (e.key === "ArrowLeft") stepRef.current(view.at - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view]);

  return (
    <div className="mx-auto grid max-w-6xl gap-4 px-4 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,420px)]">
      <h1 className="sr-only">Revise mistake #{mistake.id}</h1>
      <section aria-label="Board" className="mx-auto w-full max-w-[min(100%,calc(100dvh-9rem))]">
        <Board
          fen={boardFen}
          orientation={orientation}
          lastMove={last}
          arrows={arrows}
          arrowsAlways
          interactive={view.kind === "try"}
          onMove={onTry}
          id="tempo-revise"
          ariaLabel={view.kind === "try" ? `Saved position, ${sideName} to move. Try a move` : "A saved line"}
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className="text-sm font-medium">
            <span className={cx("mr-1.5 inline-block size-3 rounded-full border border-border align-middle", mistake.side === "w" ? "bg-white" : "bg-black")} aria-hidden />
            {sideName} to move · Move {moveNumberLabel(mistake)}
          </p>
          <div className="flex shrink-0 items-center">
            {view.kind === "try" && boardMoves.length ? (
              <Button size="sm" variant="ghost" onClick={closeLine} className="whitespace-nowrap">
                <RotateCcw className="size-4" aria-hidden /> Back to the position
              </Button>
            ) : null}
            <IconButton label="Flip board" onClick={flip}>
              <FlipVertical2 className="size-5" aria-hidden />
            </IconButton>
          </div>
        </div>
        {view.kind === "line" ? (
          <div className="mt-2 rounded-xl border border-accent/50 bg-accent-soft/40 px-3 py-2" role="group" aria-label="Line on the board">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <p className="min-w-0 text-sm">
                <span className="font-medium">{lineName(view.which)}</span>{" "}
                <span className="whitespace-nowrap text-ink-3 tabular">
                  · move {view.at} of {lineLength}
                </span>
              </p>
              <div className="flex items-center">
                <IconButton label="Start of the line" onClick={() => step(0)} disabled={view.at === 0} className="size-9">
                  <ChevronsLeft className="size-4" aria-hidden />
                </IconButton>
                <IconButton label="One move back" onClick={() => step(view.at - 1)} disabled={view.at === 0} className="size-9">
                  <ChevronLeft className="size-5" aria-hidden />
                </IconButton>
                {playing ? (
                  <IconButton label="Pause" onClick={() => setPlaying(false)} className="size-9">
                    <Pause className="size-4" aria-hidden />
                  </IconButton>
                ) : (
                  <IconButton
                    label={atEnd ? "Play the line again" : "Play the line"}
                    onClick={() => {
                      if (atEnd) setView({ ...view, at: 0 });
                      setPlaying(true);
                    }}
                    className="size-9"
                  >
                    <Play className="size-4" aria-hidden />
                  </IconButton>
                )}
                <IconButton label="One move forward" onClick={() => step(view.at + 1)} disabled={atEnd} className="size-9">
                  <ChevronRight className="size-5" aria-hidden />
                </IconButton>
                <IconButton label="End of the line" onClick={() => step(lineLength)} disabled={atEnd} className="size-9">
                  <ChevronsRight className="size-4" aria-hidden />
                </IconButton>
                <IconButton label="Back to the position" onClick={closeLine} className="size-9">
                  <X className="size-4" aria-hidden />
                </IconButton>
              </div>
            </div>
            <LineMoves label="Line on the board" fen={mistake.fen} line={lineOf(view.which)} at={view.at} onPick={step} />
          </div>
        ) : null}
      </section>

      <aside className="card h-fit space-y-5 p-4" aria-label="Revision">
        <div className="flex items-center justify-between gap-2">
          <Link href={libraryHref} className="inline-flex items-center gap-1.5 text-sm text-ink-2 hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden /> Mistake Library
          </Link>
          <span className="text-xs text-ink-3 tabular">
            <span className="font-mono font-semibold text-ink-2">#{mistake.id}</span>
            {position ? ` · ${position.at} of ${position.of}` : ""}
          </span>
        </div>

        <div>
          <h2 className="font-serif text-xl font-semibold">What should {sideName} play?</h2>
          <p className="mt-1 text-sm text-ink-2">
            Work it out before you look. You can play moves on the board.
            {tried ? (
              <>
                {" "}
                You tried <span className="font-mono font-semibold text-ink">{lineText(mistake.fen, tried)}</span>
                {triedVerdict === null ? "." : triedVerdict ? ", which starts one of your better lines." : ", which does not start one of your better lines."}
              </>
            ) : null}
          </p>
        </div>

        <section aria-label="Your saved answers" className="space-y-2">
          <RevealRow label="Your classification" shown={shown("classification")} onReveal={() => reveal("classification")}>
            <MoveClassBadge classification={reviewClass(mistake.classification)} />
          </RevealRow>
          <RevealRow label="The move you played" shown={shown("played")} onReveal={() => reveal("played")}>
            <span className="font-mono text-base font-semibold">{mistake.played.san}</span>
          </RevealRow>
          {shown("played") && mistake.punishment.length ? (
            <LineCard
              name="How it is punished"
              fen={mistake.fen}
              line={punishLine}
              active={view.kind === "line" && view.which === "punish"}
              at={view.kind === "line" && view.which === "punish" ? view.at : null}
              onPlay={() => playLine("punish")}
              onPick={(at) => {
                setPlaying(false);
                setView({ kind: "line", which: "punish", at });
              }}
            />
          ) : null}
          <RevealRow label={mistake.alternatives.length > 1 ? "Your better lines" : "Your better line"} shown={shown("alternatives")} onReveal={() => reveal("alternatives")}>
            <span className="text-xs text-ink-3">{mistake.alternatives.length > 1 ? `${mistake.alternatives.length} lines` : "1 line"}</span>
          </RevealRow>
          {shown("alternatives") ? (
            <ol className="space-y-1.5" aria-label="Your better lines">
              {mistake.alternatives.map((l, i) => (
                <li key={i}>
                  <LineCard
                    name={`Better line ${i + 1}`}
                    fen={mistake.fen}
                    line={l}
                    active={view.kind === "line" && view.which === i}
                    at={view.kind === "line" && view.which === i ? view.at : null}
                    onPlay={() => playLine(i)}
                    onPick={(at) => {
                      setPlaying(false);
                      setView({ kind: "line", which: i, at });
                    }}
                  />
                </li>
              ))}
            </ol>
          ) : null}
        </section>

        <section aria-labelledby="recall-h" className="space-y-2">
          <h3 id="recall-h" className="text-sm font-medium">How well did you remember?</h3>
          <div className="grid gap-1.5 sm:grid-cols-3 lg:grid-cols-1">
            {RECALL_RESULTS.map((r) => (
              <Button
                key={r.id}
                size="sm"
                variant={recorded === r.id ? "primary" : "secondary"}
                aria-pressed={recorded === r.id}
                loading={saving === r.id}
                disabled={!!recorded || !!saving}
                onClick={() => void record(r.id)}
              >
                {r.label}
              </Button>
            ))}
          </div>
          {error ? <p className="text-sm text-bad" role="alert">{error}</p> : null}
          {recorded ? (
            <div className="flex flex-wrap items-center gap-2 pt-1" role="status">
              <span className="text-sm text-ink-2">Recorded.</span>
              {next ? (
                <Button variant="primary" size="sm" onClick={() => router.push(reviseHref(next.id, filter))}>
                  Next mistake
                </Button>
              ) : (
                <ButtonLink href={libraryHref} variant="primary" size="sm">
                  Back to the library
                </ButtonLink>
              )}
            </div>
          ) : next ? (
            <p className="text-xs text-ink-3">
              Or <Link href={reviseHref(next.id, filter)} className="underline underline-offset-2 hover:text-ink">skip to the next one</Link>.
            </p>
          ) : null}
        </section>

        <section aria-labelledby="history-h" className="space-y-1.5 border-t border-border pt-4">
          <h3 id="history-h" className="text-sm font-medium">
            History <span className="font-normal text-ink-3">· saved {formatDay(mistake.createdAt)}</span>
          </h3>
          {revisions.length ? (
            <ol className="space-y-1 text-sm" aria-label="Past revisions, newest first">
              {[...revisions].reverse().slice(0, 8).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2">
                  <span className="text-ink-2">{formatDay(r.at)}</span>
                  <span className={cx("font-medium", r.result === "remembered" ? "text-good" : r.result === "forgot" ? "text-bad" : "text-ink")}>{recallLabel(r.result)}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-ink-3">First time revising this one.</p>
          )}
          <p className="pt-2 text-xs text-ink-3">
            From {mistake.game.white} vs {mistake.game.black}.{" "}
            {hasGame ? (
              <>
                <Link href={`/analyze?game=${encodeURIComponent(mistake.gameId)}&ply=${mistake.ply - 1}`} className="underline underline-offset-2 hover:text-ink">
                  Open the game
                </Link>{" "}
                (its review shows the answer).
              </>
            ) : (
              "The game is no longer saved; this position is kept."
            )}
          </p>
        </section>
      </aside>
    </div>
  );
}

function RevealRow({ label, shown, onReveal, children }: { label: string; shown: boolean; onReveal: () => void; children: React.ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border px-3 py-1.5">
      <span className="text-sm text-ink-2">{label}</span>
      {shown ? (
        <span aria-live="polite">{children}</span>
      ) : (
        <Button size="sm" variant="ghost" onClick={onReveal} aria-label={`Reveal ${label.toLowerCase()}`}>
          <Eye className="size-4" aria-hidden /> Reveal
        </Button>
      )}
    </div>
  );
}

/** A saved line as written; each move shows the board after it. */
function LineMoves({ label, fen, line, at, onPick }: { label: string; fen: string; line: Line; at: number | null; onPick: (at: number) => void }) {
  return (
    <p className="font-mono text-sm leading-7">
      {numberedMoves(fen, line).map((m, i) => (
        <Fragment key={i}>
          {i > 0 ? " " : null}
          <span className="whitespace-nowrap">
            {m.number ? <span className="text-ink-3">{m.number} </span> : null}
            <button
              type="button"
              onClick={() => onPick(i + 1)}
              className={cx("rounded px-0.5 font-semibold", at === i + 1 ? "bg-accent text-accent-ink" : "hover:bg-surface-2")}
              aria-label={`${label}: show the board after ${m.san}`}
            >
              {m.san}
            </button>
          </span>
        </Fragment>
      ))}
    </p>
  );
}

/** A revealed line: its name, a button that plays it on the board, and its moves (each shows the board after it). */
function LineCard({
  name,
  fen,
  line,
  active,
  at,
  onPlay,
  onPick,
}: {
  name: string;
  fen: string;
  line: Line;
  active: boolean;
  at: number | null;
  onPlay: () => void;
  onPick: (at: number) => void;
}) {
  return (
    <div className={cx("rounded-lg border px-3 py-2", active ? "border-accent bg-accent-soft/40" : "border-border")}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-ink-3">{name}</p>
        <Button size="sm" variant="ghost" onClick={onPlay} className="h-7 shrink-0 whitespace-nowrap px-2" aria-label={`Play ${name.toLowerCase()} on the board`}>
          <Play className="size-3.5" aria-hidden /> Play on board
        </Button>
      </div>
      <LineMoves label={name} fen={fen} line={line} at={at} onPick={onPick} />
    </div>
  );
}
