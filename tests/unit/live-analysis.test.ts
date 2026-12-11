import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StockfishEngine } from "@/lib/engine/engine";
import { useLiveAnalysis } from "@/hooks/useLiveAnalysis";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const AFTER_E4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const opts = { depth: 18, multiPv: 1, pauseWhenHidden: false, debounceMs: 10 };

/** A shared engine that is busy with someone else's search (a game review), unless this hook starts one. */
function fakeEngine() {
  const engine = {
    isSearching: true,
    stop: vi.fn(),
    analyze: vi.fn(() => new Promise(() => undefined)),
  };
  return engine as typeof engine & StockfishEngine;
}

afterEach(() => vi.useRealTimers());

describe("live analysis on the shared engine", () => {
  it("does not stop a review's search when it is paused and the board moves", () => {
    const engine = fakeEngine();
    const { rerender, unmount } = renderHook(({ fen }) => useLiveAnalysis(engine, fen, false, opts), { initialProps: { fen: START } });
    // Stepping through the game while the review runs: each move re-runs the paused analysis.
    rerender({ fen: AFTER_E4 });
    rerender({ fen: START });
    unmount();
    expect(engine.stop).not.toHaveBeenCalled();
    expect(engine.analyze).not.toHaveBeenCalled();
  });

  it("stops its own search when it is paused or goes away", () => {
    vi.useFakeTimers();
    const engine = fakeEngine();
    const { rerender, unmount } = renderHook(({ on }) => useLiveAnalysis(engine, START, on, opts), { initialProps: { on: true } });
    vi.advanceTimersByTime(20);
    expect(engine.analyze).toHaveBeenCalledTimes(1);
    rerender({ on: false });
    expect(engine.stop).toHaveBeenCalledTimes(1);

    rerender({ on: true });
    vi.advanceTimersByTime(20);
    unmount();
    expect(engine.stop).toHaveBeenCalledTimes(2);
  });
});
