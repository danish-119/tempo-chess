"use client";

import { useCallback, useState } from "react";
import { useSettings } from "@/components/providers/SettingsProvider";
import { type Orientation, oppositeOrientation, resolveOrientation } from "@/lib/orientation";

/**
 * The board orientation for a screen. `natural` is what the screen would choose by itself; on viewing screens the
 * player's saved preference wins when they have pinned a side (pass `followPreference: false` for boards that always
 * show one side, such as a saved mistake). `flip` turns this board only, until the screen or what it shows changes.
 */
export function useBoardOrientation(natural: Orientation, { followPreference = true }: { followPreference?: boolean } = {}): { orientation: Orientation; flip: () => void } {
  const { settings } = useSettings();
  const base = followPreference ? resolveOrientation(settings.boardOrientation, natural) : natural;
  // A flip belongs to the orientation it was made from, so a new game (or a changed preference) starts unflipped.
  const [flippedFrom, setFlippedFrom] = useState<Orientation | null>(null);
  const orientation = flippedFrom === base ? oppositeOrientation(base) : base;
  const flip = useCallback(() => setFlippedFrom((f) => (f === base ? null : base)), [base]);
  return { orientation, flip };
}
