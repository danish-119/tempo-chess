"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Bookmark, Brain, Pencil, Search, Trash2 } from "lucide-react";
import { MoveClassBadge } from "@/components/analysis/MoveClassBadge";
import { MiniBoard } from "@/components/learn/MiniBoard";
import { MistakeEditor } from "@/components/mistakes/MistakeEditor";
import { useAccount } from "@/components/providers/AccountProvider";
import { Dialog } from "@/components/ui/Dialog";
import { PageHeader } from "@/components/ui/PageHeader";
import { Alert, Button, ButtonLink, EmptyState, IconButton, cx, inputClass } from "@/components/ui/primitives";
import { ListSkeleton } from "@/components/ui/Skeleton";
import {
  CLASSIFICATIONS,
  type Classification,
  type Mistake,
  type MistakeFilter,
  type MistakeSort,
  filterFromParams,
  filterMistakes,
  filterToParams,
  formatDay,
  lastRevision,
  moveNumberLabel,
  recallLabel,
  reviewClass,
  reviseHref,
} from "@/lib/mistakes";
import { setQuery } from "@/lib/url";
import { StorageError, deleteMistake, listGames, listMistakes } from "@/lib/storage/db";

type Load = { status: "loading" } | { status: "ready"; mistakes: Mistake[]; gameIds: Set<string> } | { status: "error"; message: string };

const SHOW: { id: Classification | "all"; label: string }[] = [{ id: "all", label: "All" }, ...CLASSIFICATIONS];

const gameDate = (d?: string) => (d && !d.includes("?") ? d.replace(/\./g, "-") : null);

/**
 * The player's Mistake Library: positions they saved from their games, newest first, to open and revise. The list
 * shows the position (from the side to move, the side that has to find the move), the record id, the game, when it was saved, the move number and the player's own label; never
 * the moves themselves, which are kept for revision.
 */
export function MistakeLibrary() {
  const account = useAccount();
  const [load, setLoad] = useState<Load>({ status: "loading" });
  // The search, filter and sort live in the address, so Back returns to them and revision follows the same order.
  const params = useSearchParams();
  const [filter, setFilterState] = useState<MistakeFilter>(() => filterFromParams((k) => params.get(k)));
  const setFilter = (fn: (f: MistakeFilter) => MistakeFilter) =>
    setFilterState((f) => {
      const next = fn(f);
      setQuery(filterToParams(next));
      return next;
    });
  const [editing, setEditing] = useState<Mistake | null>(null);
  const [deleting, setDeleting] = useState<Mistake | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const closeEditor = useCallback(() => setEditing(null), []);
  const closeDelete = useCallback(() => setDeleting(null), []);

  useEffect(() => {
    if (account.status === "loading") return;
    let alive = true;
    Promise.all([listMistakes(), listGames()]).then(
      ([mistakes, games]) => alive && setLoad({ status: "ready", mistakes, gameIds: new Set(games.map((g) => g.id)) }),
      (err: unknown) => alive && setLoad({ status: "error", message: err instanceof StorageError ? err.message : "Could not load your Mistake Library." }),
    );
    return () => {
      alive = false;
    };
  }, [account.status]);

  const shown = useMemo(() => (load.status === "ready" ? filterMistakes(load.mistakes, filter) : []), [load, filter]);

  const replace = (m: Mistake) =>
    setLoad((l) => (l.status === "ready" ? { ...l, mistakes: l.mistakes.map((x) => (x.id === m.id ? m : x)) } : l));

  const confirmDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteMistake(deleting.id);
      setLoad((l) => (l.status === "ready" ? { ...l, mistakes: l.mistakes.filter((x) => x.id !== deleting.id) } : l));
      setNotice(`#${deleting.id} deleted.`);
      setDeleting(null);
    } catch (err) {
      setNotice(err instanceof StorageError ? err.message : "Could not delete it. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const header = (
    <PageHeader
      eyebrow="Review"
      title="Mistake Library"
      subtitle="Positions you saved from your games. Open one, find the better move yourself, then check what you recorded."
      back={{ href: "/review", label: "Back to Review" }}
      actions={
        load.status === "ready" && shown.length ? (
          <ButtonLink href={reviseHref(shown[0].id, filter)} variant="primary">
            <Brain className="size-4" aria-hidden /> Revise
          </ButtonLink>
        ) : null
      }
    />
  );

  if (load.status === "loading") {
    return (
      <>
        {header}
        <ListSkeleton label="Loading your Mistake Library…" rows={4} />
      </>
    );
  }
  if (load.status === "error") {
    return (
      <>
        {header}
        <Alert tone="error" title="Couldn't load your mistakes">{load.message}</Alert>
      </>
    );
  }
  if (load.mistakes.length === 0) {
    return (
      <>
        {header}
        <EmptyState icon={<Bookmark className="size-8" aria-hidden />} title="No saved mistakes yet">
          <p>
            Open one of your games, step to a move you want to remember and press <strong>Save as mistake</strong> beside the board controls.
          </p>
          <ButtonLink href="/review" variant="primary" className="mt-3">Go to your games</ButtonLink>
        </EmptyState>
      </>
    );
  }

  return (
    <>
      {header}
      <div className="mb-4 space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label className="relative flex-1">
            <span className="sr-only">Search by record, player or date</span>
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-3" aria-hidden />
            <input
              type="search"
              className={cx(inputClass, "pl-9")}
              placeholder="Search by #id, player or date"
              value={filter.query}
              onChange={(e) => setFilter((f) => ({ ...f, query: e.target.value }))}
            />
          </label>
          <select
            value={filter.sort}
            onChange={(e) => setFilter((f) => ({ ...f, sort: e.target.value as MistakeSort }))}
            aria-label="Sort"
            className="h-10 rounded-lg border border-border bg-surface px-2 text-sm text-ink"
          >
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </div>
        <div role="radiogroup" aria-label="Show" className="inline-flex flex-wrap rounded-full border border-border p-0.5">
          {SHOW.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={filter.classification === s.id}
              onClick={() => setFilter((f) => ({ ...f, classification: s.id }))}
              className={cx(
                "h-7 rounded-full px-3 text-xs font-medium transition-colors",
                filter.classification === s.id ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink",
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {notice ? (
        <p className="mb-3 text-sm text-ink-2" role="status">
          {notice}
        </p>
      ) : null}

      {shown.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-ink-2">No saved mistakes match.</p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface" aria-label="Saved mistakes">
          {shown.map((m) => {
            const last = lastRevision(m);
            const date = gameDate(m.game.date);
            return (
              <li key={m.id} className="flex items-center gap-3 px-3 py-3 sm:gap-4 sm:px-4">
                <Link href={reviseHref(m.id, filter)} className="block size-20 shrink-0 sm:size-24" aria-label={`Revise #${m.id}`}>
                  <MiniBoard fen={m.fen} flip={m.side === "b"} className="!max-h-none size-full" />
                </Link>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono text-sm font-semibold">#{m.id}</span>
                    <MoveClassBadge classification={reviewClass(m.classification)} size="sm" />
                  </div>
                  <p className="text-sm">
                    Move {moveNumberLabel(m)} · <span className="whitespace-nowrap">{m.side === "w" ? "White" : "Black"} to move</span>
                  </p>
                  <p className="truncate text-xs text-ink-3">
                    {load.gameIds.has(m.gameId) ? (
                      <Link href={`/analyze?game=${encodeURIComponent(m.gameId)}&ply=${m.ply - 1}`} className="underline-offset-2 hover:text-ink hover:underline">
                        {m.game.white} vs {m.game.black}
                      </Link>
                    ) : (
                      <span title="The original game is no longer saved; this position is kept.">
                        {m.game.white} vs {m.game.black} (game no longer saved)
                      </span>
                    )}
                    {date ? ` · ${date}` : ""}
                  </p>
                  <p className="text-xs text-ink-3">
                    <span className="whitespace-nowrap">Saved {formatDay(m.createdAt)}</span> ·{" "}
                    {last ? (
                      <>
                        <span className="whitespace-nowrap">revised {m.revisions.length}×</span> ·{" "}
                        <span className="whitespace-nowrap">last: {recallLabel(last.result).toLowerCase()}</span>
                      </>
                    ) : (
                      <span className="whitespace-nowrap">not revised yet</span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
                  <ButtonLink href={reviseHref(m.id, filter)} size="sm" className="max-sm:hidden">
                    Revise
                  </ButtonLink>
                  <div className="flex">
                    <IconButton label={`Edit #${m.id}`} onClick={() => setEditing(m)} className="size-9">
                      <Pencil className="size-4" aria-hidden />
                    </IconButton>
                    <IconButton label={`Delete #${m.id}`} onClick={() => setDeleting(m)} className="size-9 hover:text-bad">
                      <Trash2 className="size-4" aria-hidden />
                    </IconButton>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editing ? (
        <MistakeEditor
          open
          onClose={closeEditor}
          target={{ gameId: editing.gameId, ply: editing.ply, fen: editing.fen, played: editing.played.uci, game: editing.game }}
          existing={editing}
          onSaved={(m) => {
            replace(m);
            setEditing(null);
            setNotice(`#${m.id} saved.`);
          }}
        />
      ) : null}

      <Dialog open={!!deleting} onClose={closeDelete} title="Delete this mistake?" size="md">
        {deleting ? (
          <div className="space-y-4">
            <p className="text-sm text-ink-2">
              <span className="font-mono font-semibold text-ink">#{deleting.id}</span> and its revision history will be deleted. The game itself is kept.
            </p>
            <div className="flex gap-2">
              <Button variant="danger" onClick={() => void confirmDelete()} loading={busy}>
                <Trash2 className="size-4" aria-hidden /> Delete
              </Button>
              <Button variant="ghost" onClick={closeDelete}>Cancel</Button>
            </div>
          </div>
        ) : null}
      </Dialog>
    </>
  );
}
