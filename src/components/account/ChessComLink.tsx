"use client";

import { useState } from "react";
import { Link2, Pencil, Unlink } from "lucide-react";
import { useSettings } from "@/components/providers/SettingsProvider";
import { Alert, Button, Field, cx, inputClass } from "@/components/ui/primitives";
import { ChessComError, fetchProfile } from "@/lib/chesscom/client";

/**
 * The player's own Chess.com username, kept with their account. It is set only here (searching for games never
 * changes it); it puts the player's side at the bottom of the board in their own games and starts the Chess.com
 * search. The name is checked with Chess.com before it is linked.
 */
export function ChessComLink() {
  const { settings, ready, update } = useSettings();
  const linked = settings.chessComLinked;
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = () => {
    setName(linked);
    setError(null);
    setEditing(true);
  };

  const link = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const profile = await fetchProfile(name);
      update({ chessComLinked: profile.username });
      setEditing(false);
    } catch (err) {
      setError(
        err instanceof ChessComError
          ? err.code === "NOT_FOUND"
            ? "Chess.com has no player with that username."
            : err.message
          : "Could not check the username with Chess.com. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl border border-border bg-surface p-5" aria-labelledby="chesscom-h">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 id="chesscom-h" className="font-semibold">
            Your Chess.com account
          </h2>
          <p className="mt-1 text-sm text-ink-2">
            {linked ? (
              <>
                Linked to <strong className="text-ink">{linked}</strong>. In your games your side is at the bottom of the board; other players&apos; games show
                White at the bottom.
              </>
            ) : (
              "Link your Chess.com username so your side is at the bottom of the board in your own games. Other players' games show White at the bottom."
            )}
          </p>
        </div>
        {editing || !ready ? null : linked ? (
          <div className="flex gap-2">
            <Button variant="secondary" onClick={start}>
              <Pencil className="size-4" aria-hidden /> Change
            </Button>
            <Button variant="ghost" onClick={() => update({ chessComLinked: "" })}>
              <Unlink className="size-4" aria-hidden /> Unlink
            </Button>
          </div>
        ) : (
          <Button variant="primary" onClick={start}>
            <Link2 className="size-4" aria-hidden /> Link Chess.com
          </Button>
        )}
      </div>
      {editing ? (
        <form onSubmit={(e) => void link(e)} className="mt-4 space-y-3 border-t border-border pt-4">
          <Field label="Chess.com username" hint="Your username or your profile link, such as chess.com/member/your-name.">
            {(p) => (
              <input
                {...p}
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                autoComplete="off"
                spellCheck={false}
                className={cx(inputClass, "h-10")}
              />
            )}
          </Field>
          {error ? <Alert tone="error">{error}</Alert> : null}
          <div className="flex gap-2">
            <Button type="submit" variant="primary" loading={busy} disabled={!name.trim()}>
              Link
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
