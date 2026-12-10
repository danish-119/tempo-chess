"use client";

import { useCallback } from "react";
import { useSettings } from "@/components/providers/SettingsProvider";
import { type Orientation, oppositeOrientation, resolveOrientation } from "@/lib/orientation";

/**
 * The board orientation for a viewing screen (review, saved games, the analysis board, the editor, Watch engines,
 * the Mistake Library). `natural` is what the screen would choose by itself; the player's saved preference wins
 * when they have pinned a side. `flip` turns the board and remembers the side now shown, for every viewing screen.
 */
export function useBoardOrientation(natural: Orientation): { orientation: Orientation; flip: () => void } {
  const { settings, update } = useSettings();
  const orientation = resolveOrientation(settings.boardOrientation, natural);
  const flip = useCallback(() => update({ boardOrientation: oppositeOrientation(orientation) }), [orientation, update]);
  return { orientation, flip };
}
