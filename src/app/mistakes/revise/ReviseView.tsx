"use client";

import { Chess } from "chess.js";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Eye, FlipVertical2, RotateCcw } from "lucide-react";
import { MoveClassBadge } from "@/components/analysis/MoveClassBadge";
import { Board, type BoardArrow } from "@/components/board/Board";
import { useAccount } from "@/components/providers/AccountProvider";
import { Alert, Button, ButtonLink, IconButton, cx } from "@/components/ui/primitives";
import { BoardPageSkeleton } from "@/components/ui/Skeleton";
import { useBoardOrientation } from "@/hooks/useBoardOrientation";
import { parseUci } from "@/lib/chess/line";
import {
  type Mistake,
  type MistakeFilter,
  RECALL_RESULTS,
  type RecallResult,
  filterFromParams,
  filterMistakes,
  filterToParams,
  formatDay,
  moveNumberLabel,
  moveRef,
  recallLabel,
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

/**
 * Revising one saved mistake, for active recall. At first only the position, whose turn it is and the move number
 * are shown: no classification, no moves, no engine. The player may try moves on the board (nothing judges them
 * until they choose to look), reveal each saved answer on its own, and then record how well they remembered.
 */
function Revise({ mistake, hasGame, next, position, filter }: { mistake: Mistake; hasGame: boolean; next: Mistake | null; position: { at: number; of: number } | null; filter: MistakeFilter }) {
  const router = useRouter();
  const { orientation, flip } = useBoardOrientation(orientationFor(mistake.side), { followPreference: false });
  const [revealed, setRevealed] = useState<Set<Reveal>>(new Set());
  const [tried, setTried] = useState<{ uci: string; san: string; fen: string } | null>(null);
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

  const onTry = (uci: string): boolean => {
    const move = moveRef(mistake.fen, uci);
    if (!move) return false;
    const chess = new Chess(mistake.fen);
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    setTried({ ...move, fen: chess.fen() });
    return true;
  };

  // The saved answers are drawn only once revealed, and only on the saved position (not after a tried move).
  const arrows = useMemo<BoardArrow[]>(() => {
    if (tried) return [];
    const out: BoardArrow[] = [];
    const add = (uci: string, kind: BoardArrow["kind"]) => {
      const p = parseUci(uci);
      if (p) out.push({ from: p.from, to: p.to, kind });
    };
    if (revealed.has("played")) add(mistake.played.uci, "played");
    if (revealed.has("alternatives")) for (const a of mistake.alternatives) add(a.uci, "alt");
    return out;
  }, [tried, revealed, mistake]);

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

  const triedVerdict = tried && shown("alternatives") ? mistake.alternatives.some((a) => a.uci === tried.uci) : null;
  const sideName = mistake.side === "w" ? "White" : "Black";

  return (
    <div className="mx-auto grid max-w-6xl gap-4 px-4 py-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,400px)]">
      <h1 className="sr-only">Revise mistake #{mistake.id}</h1>
      <section aria-label="Board" className="mx-auto w-full max-w-[min(100%,calc(100dvh-9rem))]">
        <Board
          fen={tried?.fen ?? mistake.fen}
          orientation={orientation}
          lastMove={tried ? parseUci(tried.uci) : null}
          arrows={arrows}
          arrowsAlways
          interactive={!tried}
          onMove={onTry}
          id="tempo-revise"
          ariaLabel={`Saved position, ${sideName} to move. Try a move`}
        />
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className="text-sm font-medium">
            <span className={cx("mr-1.5 inline-block size-3 rounded-full border border-border align-middle", mistake.side === "w" ? "bg-white" : "bg-black")} aria-hidden />
            {sideName} to move · Move {moveNumberLabel(mistake)}
          </p>
          <div className="flex items-center">
            {tried ? (
              <Button size="sm" variant="ghost" onClick={() => setTried(null)}>
                <RotateCcw className="size-4" aria-hidden /> Back to the position
              </Button>
            ) : null}
            <IconButton label="Flip board" onClick={flip}>
              <FlipVertical2 className="size-5" aria-hidden />
            </IconButton>
          </div>
        </div>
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
            Work it out before you look. You can try a move on the board.
            {tried ? (
              <>
                {" "}
                You tried <span className="font-mono font-semibold text-ink">{tried.san}</span>
                {triedVerdict === null ? "." : triedVerdict ? ", one of your better moves." : ", which is not one of your better moves."}
              </>
            ) : null}
          </p>
        </div>

        <section aria-label="Your saved answers" className="space-y-2">
          <RevealRow label="Your classification" shown={shown("classification")} onReveal={() => reveal("classification")}>
            <MoveClassBadge classification={mistake.classification} />
          </RevealRow>
          <RevealRow label="The move you played" shown={shown("played")} onReveal={() => reveal("played")}>
            <span className="font-mono text-base font-semibold">{mistake.played.san}</span>
          </RevealRow>
          <RevealRow label={mistake.alternatives.length > 1 ? "Your better moves" : "Your better move"} shown={shown("alternatives")} onReveal={() => reveal("alternatives")}>
            <span className="font-mono text-base font-semibold">{mistake.alternatives.map((a) => a.san).join(", ")}</span>
          </RevealRow>
        </section>

        <section aria-labelledby="recall-h" className="space-y-2">
          <h3 id="recall-h" className="text-sm font-medium">How well did you remember?</h3>
          <div className="grid gap-1.5 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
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
