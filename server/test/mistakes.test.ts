import { describe, expect, it } from "vitest";
import { MAX_ALTERNATIVES, checkPosition } from "../src/mistakes";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
/** After 1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6: Black just played Nf6, White to move (move 4). */
const ITALIAN = "r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4";
/** White to move, a pawn on b7 can promote. */
const PROMO = "8/1P6/8/8/8/8/6k1/4K3 w - - 0 50";

describe("saved mistake positions", () => {
  it("accepts legal moves and works out SAN, side to move and move number", () => {
    const r = checkPosition(ITALIAN, "f3g5", ["e1g1", "d2d3"]);
    expect(typeof r).toBe("object");
    if (typeof r === "string") return;
    expect(r.side).toBe("w");
    expect(r.moveNumber).toBe(4);
    expect(r.played).toEqual({ uci: "f3g5", san: "Ng5" });
    expect(r.alternatives).toEqual([
      { uci: "e1g1", san: "O-O" },
      { uci: "d2d3", san: "d3" },
    ]);
  });

  it("knows Black is to move", () => {
    const r = checkPosition("rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1", "f7f6", ["e7e5"]);
    if (typeof r === "string") throw new Error(r);
    expect(r.side).toBe("b");
    expect(r.moveNumber).toBe(1);
    expect(r.played.san).toBe("f6");
  });

  it("keeps promotions in UCI and SAN", () => {
    const r = checkPosition(PROMO, "b7b8r", ["b7b8q"]);
    if (typeof r === "string") throw new Error(r);
    expect(r.played).toEqual({ uci: "b7b8r", san: "b8=R" });
    expect(r.alternatives[0]).toEqual({ uci: "b7b8q", san: "b8=Q" });
  });

  it("refuses illegal positions and moves", () => {
    expect(checkPosition("not a fen", "e2e4", ["d2d4"])).toMatch(/not a legal chess position/);
    expect(checkPosition(START, "e2e5", ["d2d4"])).toMatch(/move played is not legal/);
    expect(checkPosition(START, "e2e4", ["e7e5"])).toMatch(/better moves is not legal/);
    expect(checkPosition(START, "e2e4", ["E2E4"])).toMatch(/better moves is not legal/);
  });

  it("needs at least one better move, distinct and different from the move played", () => {
    expect(checkPosition(START, "e2e4", [])).toMatch(/at least one/);
    expect(checkPosition(START, "e2e4", ["e2e4"])).toMatch(/cannot be the move that was played/);
    expect(checkPosition(START, "e2e4", ["d2d4", "d2d4"])).toMatch(/twice/);
    const many = ["a2a3", "b2b3", "c2c3", "d2d3", "f2f3", "g2g3", "h2h3", "a2a4", "b2b4"];
    expect(many.length).toBeGreaterThan(MAX_ALTERNATIVES);
    expect(checkPosition(START, "e2e4", many)).toMatch(/at most/);
  });
});
