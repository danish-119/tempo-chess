"use client";

import { Cpu, Monitor, Moon, Palette, ShieldCheck, Sun, Volume2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useAccount } from "@/components/providers/AccountProvider";
import { useSettings } from "@/components/providers/SettingsProvider";
import type { Settings } from "@/lib/settings";
import { Button, Field, Toggle, cx, inputClass } from "@/components/ui/primitives";
import { detectSupport, recommendedThreads, resetEngine } from "@/lib/engine/client";
import { REVIEW_PRESETS } from "@/lib/review/review";
import { BOARD_THEMES, PIECE_SETS, boardTheme, pieceUrl } from "@/lib/appearance";
import { playSound } from "@/lib/sound";
import { SITE } from "@/lib/site";

const ORIENTATION_CHOICES: [Settings["boardOrientation"], string][] = [
  ["auto", "Auto"],
  ["white", "White"],
  ["black", "Black"],
];

type TabId = "appearance" | "sound" | "engine" | "data";
const TABS: { id: TabId; label: string; Icon: typeof Palette }[] = [
  { id: "appearance", label: "Appearance", Icon: Palette },
  { id: "sound", label: "Sound & coach", Icon: Volume2 },
  { id: "engine", label: "Engine", Icon: Cpu },
  { id: "data", label: "Account & data", Icon: ShieldCheck },
];
const THEMES = [
  { id: "system", label: "System", Icon: Monitor },
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
] as const;

/** A titled group of settings inside a tab. */
function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h3 className="eyebrow !text-[11px]">{title}</h3>
      <div className="space-y-1">{children}</div>
    </section>
  );
}

const swatchRing = "ring-offset-2 ring-offset-bg peer-checked:ring-2 peer-checked:ring-accent peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--focus)]";

export function SettingsView() {
  const { settings, update, reset, closeSettings } = useSettings();
  const [support, setSupport] = useState<ReturnType<typeof detectSupport> | null>(null);
  const [picked, setTab] = useState<TabId>("appearance");
  // Account & data is for players (an account or a guest); a visitor has no account yet.
  const player = useAccount().status === "user";
  const tabs = player ? TABS : TABS.filter((t) => t.id !== "data");
  const tab = tabs.some((t) => t.id === picked) ? picked : "appearance";

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupport(detectSupport());
  }, []);

  const engineChange = (patch: Parameters<typeof update>[0]) => {
    update(patch);
    void resetEngine(); // re-created with new options on next use
  };

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label="Settings sections" className={cx("grid gap-1 rounded-2xl border border-border bg-surface p-1", player ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3")}>
        {tabs.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`settings-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`settings-panel-${id}`}
            onClick={() => setTab(id)}
            className={cx(
              "flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors",
              tab === id ? "bg-accent text-accent-ink shadow-sm" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`settings-panel-${tab}`} aria-labelledby={`settings-tab-${tab}`} className="space-y-8">
        {tab === "appearance" ? (
          <>
            <Group title="Theme">
              <div className="grid grid-cols-3 gap-1 rounded-xl border border-border bg-bg p-1" role="radiogroup" aria-label="Theme">
                {THEMES.map(({ id, label, Icon }) => (
                  <label
                    key={id}
                    className={cx(
                      "flex cursor-pointer items-center justify-center gap-2 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-within:ring-2 focus-within:ring-[var(--focus)]",
                      settings.theme === id ? "bg-accent text-accent-ink shadow-sm" : "text-ink-2 hover:bg-surface-2",
                    )}
                  >
                    <input type="radio" name="theme" className="sr-only" aria-label={id} checked={settings.theme === id} onChange={() => update({ theme: id })} />
                    <Icon className="size-4" aria-hidden />
                    {label}
                  </label>
                ))}
              </div>
            </Group>

            <Group title="Board">
              <fieldset>
                <legend className="sr-only">Board colours</legend>
                <div className="grid grid-cols-4 gap-3 sm:grid-cols-8">
                  {BOARD_THEMES.map((t) => (
                    <label key={t.id} className="cursor-pointer text-center text-[11px] text-ink-2">
                      <input type="radio" name="boardTheme" className="peer sr-only" checked={settings.boardTheme === t.id} onChange={() => update({ boardTheme: t.id })} />
                      <span className={cx("mb-1.5 grid aspect-square grid-cols-2 overflow-hidden rounded-lg", swatchRing)} aria-hidden>
                        <span style={{ background: t.light }} />
                        <span style={{ background: t.dark }} />
                        <span style={{ background: t.dark }} />
                        <span style={{ background: t.light }} />
                      </span>
                      {t.label}
                    </label>
                  ))}
                </div>
              </fieldset>
              <fieldset className="mt-4">
                <legend className="mb-1.5 text-sm font-medium">At the bottom of the board</legend>
                <div className="flex flex-wrap gap-1.5">
                  {ORIENTATION_CHOICES.map(([id, label]) => (
                    <label key={id} className="cursor-pointer">
                      <input type="radio" name="boardOrientation" className="peer sr-only" checked={settings.boardOrientation === id} onChange={() => update({ boardOrientation: id })} />
                      <span className="inline-flex h-8 items-center rounded-full border border-border px-3 text-xs font-medium text-ink-2 peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-ink peer-focus-visible:ring-2 peer-focus-visible:ring-accent">
                        {label}
                      </span>
                    </label>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-ink-3">
                  For reviews, saved games and the analysis board. Auto puts your side at the bottom in your own games (link your Chess.com username on your Account page) and White in anyone else&apos;s. Flipping a board turns only that board. Puzzles, lessons, games you play and your Mistake Library keep the side to move at the bottom.
                </p>
              </fieldset>
            </Group>

            <Group title="Pieces">
              <fieldset>
                <legend className="sr-only">Piece set</legend>
                <div className="grid grid-cols-5 gap-3">
                  {PIECE_SETS.map((p) => (
                    <label key={p.id} className="cursor-pointer text-center text-[11px] text-ink-2" title={p.license}>
                      <input type="radio" name="pieceSet" className="peer sr-only" checked={settings.pieceSet === p.id} onChange={() => update({ pieceSet: p.id })} />
                      <span className={cx("mb-1.5 flex aspect-square items-center justify-center rounded-lg", swatchRing)} style={{ background: boardTheme(settings.boardTheme).light }} aria-hidden>
                        {p.id === "classic" ? (
                          <span className="text-3xl leading-none text-black">♞</span>
                        ) : (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={pieceUrl(p.id, "wN")} alt="" className="size-4/5" />
                        )}
                      </span>
                      {p.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </Group>

            <Group title="On the board">
              <div className="divide-y divide-border">
                <Toggle label="Board coordinates" checked={settings.showCoordinates} onChange={(v) => update({ showCoordinates: v })} />
                <Toggle label="Show legal moves" checked={settings.showLegalMoves} onChange={(v) => update({ showLegalMoves: v })} />
                <Toggle label="Move-quality badges on the board" checked={settings.showBoardBadges} onChange={(v) => update({ showBoardBadges: v })} />
                <Toggle label="Evaluation bar" checked={settings.showEvalBar} onChange={(v) => update({ showEvalBar: v })} />
                <Toggle label="Engine arrows" checked={settings.showArrows} onChange={(v) => update({ showArrows: v })} />
                <Toggle label="Piece animations" checked={settings.animations} onChange={(v) => update({ animations: v })} />
                <Toggle label="Colour-blind-safe move colours" checked={settings.colorBlindSafe} onChange={(v) => update({ colorBlindSafe: v })} />
              </div>
            </Group>
          </>
        ) : null}

        {tab === "sound" ? (
          <>
            <Group title="Sound">
              <div className="divide-y divide-border">
                <Toggle
                  label="Sounds"
                  checked={settings.sound}
                  onChange={(v) => {
                    update({ sound: v });
                    if (v) playSound("move", settings.soundVolume);
                  }}
                />
                {settings.sound ? (
                  <div className="py-3">
                    <Field label={`Volume: ${Math.round(settings.soundVolume * 100)}%`}>
                      {(p) => (
                        <input
                          {...p}
                          type="range"
                          min={0}
                          max={1}
                          step={0.05}
                          value={settings.soundVolume}
                          onChange={(e) => update({ soundVolume: Number(e.target.value) })}
                          onPointerUp={() => playSound("capture", settings.soundVolume)}
                          onKeyUp={() => playSound("move", settings.soundVolume)}
                          className="accent-[var(--accent)]"
                        />
                      )}
                    </Field>
                  </div>
                ) : null}
              </div>
            </Group>
            <Group title="Coach & accessibility">
              <div className="divide-y divide-border">
                <Toggle label="Coach speaks its feedback aloud" checked={settings.coachVoice} onChange={(v) => update({ coachVoice: v })} />
                <Toggle label="Announce moves to screen readers" checked={settings.announceMoves} onChange={(v) => update({ announceMoves: v })} />
                <Toggle label="Glossary hints" checked={settings.showGlossaryHints} onChange={(v) => update({ showGlossaryHints: v })} />
              </div>
            </Group>
          </>
        ) : null}

        {tab === "engine" ? (
          <>
            <Group title="Performance">
              <div className="divide-y divide-border">
                <Toggle
                  label="Force single-threaded engine"
                  checked={settings.engineMode === "single"}
                  onChange={(v) => engineChange({ engineMode: v ? "single" : "auto" })}
                />
                <Toggle label="Pause when tab is hidden" checked={settings.pauseWhenHidden} onChange={(v) => update({ pauseWhenHidden: v })} />
              </div>
              <div className="grid gap-4 pt-3 sm:grid-cols-2">
                <Field label={`Threads: ${settings.threads === 0 ? `Auto (${support ? recommendedThreads() : "…"})` : settings.threads}`}>
                  {(p) => (
                    <input
                      {...p}
                      type="range"
                      min={0}
                      max={typeof navigator !== "undefined" ? Math.max(1, navigator.hardwareConcurrency || 1) : 8}
                      value={settings.threads}
                      onChange={(e) => engineChange({ threads: Number(e.target.value) })}
                      className="accent-[var(--accent)]"
                    />
                  )}
                </Field>
                <Field label={`Live analysis depth: ${settings.liveDepth}`}>
                  {(p) => (
                    <input {...p} type="range" min={8} max={30} value={settings.liveDepth} onChange={(e) => update({ liveDepth: Number(e.target.value) })} className="accent-[var(--accent)]" />
                  )}
                </Field>
                <Field label={`Engine lines: ${settings.liveMultiPv}`}>
                  {(p) => (
                    <input {...p} type="range" min={1} max={5} value={settings.liveMultiPv} onChange={(e) => update({ liveMultiPv: Number(e.target.value) })} className="accent-[var(--accent)]" />
                  )}
                </Field>
              </div>
            </Group>
            <Group title="Game review">
              <Field label="Default review strength">
                {(p) => (
                  <select {...p} className={inputClass} value={settings.reviewPreset} onChange={(e) => update({ reviewPreset: e.target.value as typeof settings.reviewPreset })}>
                    {Object.values(REVIEW_PRESETS).map((r) => (
                      <option key={r.preset} value={r.preset}>
                        {r.preset[0].toUpperCase() + r.preset.slice(1)} — depth {r.depth}, ≤{r.movetimeMs / 1000}s/position
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <div className="divide-y divide-border pt-2">
                <Toggle label="Review imported games automatically" checked={settings.autoReview} onChange={(v) => update({ autoReview: v })} />
                <Toggle label="Analyse automatically" checked={settings.autoAnalyze} onChange={(v) => update({ autoAnalyze: v })} />
              </div>
            </Group>
          </>
        ) : null}

        {tab === "data" ? (
          <>
            <Group title="Accounts">
              <p className="text-sm text-ink-2">
                Your Chess.com account:{" "}
                {settings.chessComLinked ? <strong className="text-ink">{settings.chessComLinked}</strong> : "not linked"}.{" "}
                <Link href="/account" onClick={closeSettings} className="text-accent underline-offset-2 hover:underline">
                  {settings.chessComLinked ? "Change it on your Account page" : "Link it on your Account page"}
                </Link>
              </p>
              <div className="pt-2">
                <Button onClick={reset}>Reset settings</Button>
              </div>
            </Group>


            <Group title="About">
              <nav aria-label="About Tempo" className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                <Link href="/about" onClick={closeSettings} className="text-ink-2 underline-offset-2 hover:text-ink hover:underline">About &amp; licenses</Link>
                <Link href="/privacy" onClick={closeSettings} className="text-ink-2 underline-offset-2 hover:text-ink hover:underline">Privacy</Link>
                <Link href="/terms" onClick={closeSettings} className="text-ink-2 underline-offset-2 hover:text-ink hover:underline">Terms</Link>
                <a href={SITE.repoUrl} className="text-ink-2 underline-offset-2 hover:text-ink hover:underline" rel="noopener noreferrer" target="_blank">Source code</a>
              </nav>
            </Group>
          </>
        ) : null}
      </div>
    </div>
  );
}
