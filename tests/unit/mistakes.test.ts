import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAccount } from "@/lib/account/session";
import { parseSingleGame } from "@/lib/chess/pgn";
import { type Mistake, type MistakeInput, buildMistake, filterFromParams, filterMistakes, filterToParams, lineText, mistakeDraft, moveNumberLabel, readMistake, reviseHref } from "@/lib/mistakes";
import { deleteMistake, findMistake, listMistakes, recordRevision, saveGame, saveMistake, uploadMemory } from "@/lib/storage/db";

// 1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7
const game = parseSingleGame(`[White "Anna"]\n[Black "Bo"]\n[Date "2026.11.02"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 *`);

/** Black's 5...Nxd5 (ply 10), with 5...Na5 as the better move. */
function input(over: Partial<MistakeInput> = {}): MistakeInput {
  const draft = mistakeDraft(game, 10)!;
  return { ...draft, alternatives: [["c6a5"]], punishment: [], classification: "mistake", ...over };
}

describe("mistake records", () => {
  it("are drafted from the position before the move, with the game's names", () => {
    const d = mistakeDraft(game, 10)!;
    expect(d.fen).toBe(game.moves[9].fenBefore);
    expect(d.played).toBe("f6d5");
    expect(d.game).toEqual({ white: "Anna", black: "Bo", date: "2026.11.02", result: "*" });
    expect(mistakeDraft(game, 99)).toBeNull();
  });

  it("are built with SAN, side to move and move number, and reconstruct the exact position", () => {
    const m = buildMistake(input({ alternatives: [["c6a5"], ["f6d5"]] }), null, 1000);
    expect(m).toBe("A better line cannot start with the move that was played.");
    const ok = buildMistake(input({ alternatives: [["c6a5"], ["c6a5"]] }), null, 1000) as Mistake;
    expect(ok.played).toEqual({ uci: "f6d5", san: "Nxd5" });
    expect(ok.alternatives).toEqual([[{ uci: "c6a5", san: "Na5" }]]);
    expect(ok.punishment).toEqual([]);
    expect(ok.side).toBe("b");
    expect(ok.moveNumber).toBe(5);
    expect(moveNumberLabel(ok)).toBe("5…");
    expect(ok.fen).toBe(game.moves[9].fenBefore);
    expect(ok.id).toMatch(/^[A-HJKMNP-Z2-9]{8}$/);
  });

  it("refuse illegal moves and empty answers", () => {
    expect(buildMistake(input({ alternatives: [] }), null)).toMatch(/at least one/);
    expect(buildMistake(input({ alternatives: [["e1e8"]] }), null)).toMatch(/not legal/);
    expect(buildMistake(input({ alternatives: [[]] }), null)).toMatch(/at least one/);
    expect(buildMistake(input({ played: "a1a8" }), null)).toMatch(/move played is not legal/);
  });

  it("keep better lines and how the move is punished, each move checked where it is played", () => {
    // 5...Nxd5 is punished by 6. Nxf7 Kxf7 7. Qf3+; better is 5...Na5 6. Bb5+ c6.
    const m = buildMistake(input({ alternatives: [["c6a5", "c4b5", "c7c6"], ["c6a5", "c4b5", "c8d7"]], punishment: ["g5f7", "e8f7", "d1f3"] }), null) as Mistake;
    expect(m.alternatives.map((l) => l.map((x) => x.san))).toEqual([["Na5", "Bb5+", "c6"], ["Na5", "Bb5+", "Bd7"]]);
    expect(m.punishment.map((x) => x.san)).toEqual(["Nxf7", "Kxf7", "Qf3+"]);
    expect(lineText(m.fen, m.alternatives[0])).toBe("5… Na5 6. Bb5+ c6");
    expect(lineText(m.fen, [m.played, ...m.punishment])).toBe("5… Nxd5 6. Nxf7 Kxf7 7. Qf3+");
    // A punishment move for the side that just moved, or a line that goes wrong later on, is refused.
    expect(buildMistake(input({ punishment: ["c6a5"] }), null)).toMatch(/punishes it is not legal/);
    expect(buildMistake(input({ alternatives: [["c6a5", "c4b5", "c4b5"]] }), null)).toMatch(/better lines is not legal/);
  });

  it("read records saved before lines existed", () => {
    const old = { ...(buildMistake(input(), null) as Mistake), alternatives: [{ uci: "c6a5", san: "Na5" }], punishment: undefined };
    const m = readMistake(old);
    expect(m?.alternatives).toEqual([[{ uci: "c6a5", san: "Na5" }]]);
    expect(m?.punishment).toEqual([]);
    expect(readMistake({ id: "x" })).toBeNull();
  });

  it("keep their id, date saved and revisions when edited", () => {
    const first = buildMistake(input(), null, 1000) as Mistake;
    const withRevision = { ...first, revisions: [{ id: "r1", result: "forgot" as const, at: 1500 }] };
    const edited = buildMistake(input({ classification: "blunder" }), withRevision, 2000) as Mistake;
    expect(edited.id).toBe(first.id);
    expect(edited.createdAt).toBe(1000);
    expect(edited.updatedAt).toBe(2000);
    expect(edited.classification).toBe("blunder");
    expect(edited.revisions).toHaveLength(1);
  });

  it("are searched by id, players and date (never by the moves), filtered by classification and sorted by date", () => {
    const a = { ...(buildMistake(input(), null, 1000) as Mistake), id: "AAAA2222" };
    const b = { ...(buildMistake(input({ classification: "blunder", game: { white: "Cara", black: "Dmitri", date: "2026.12.01" } }), null, 2000) as Mistake), id: "BBBB3333" };
    const all = { query: "", classification: "all" as const, sort: "newest" as const };
    expect(filterMistakes([a, b], all).map((m) => m.id)).toEqual(["BBBB3333", "AAAA2222"]);
    expect(filterMistakes([a, b], { ...all, sort: "oldest" }).map((m) => m.id)).toEqual(["AAAA2222", "BBBB3333"]);
    expect(filterMistakes([a, b], { ...all, classification: "blunder" }).map((m) => m.id)).toEqual(["BBBB3333"]);
    expect(filterMistakes([a, b], { ...all, query: "#aaaa" }).map((m) => m.id)).toEqual(["AAAA2222"]);
    expect(filterMistakes([a, b], { ...all, query: "dmitri" }).map((m) => m.id)).toEqual(["BBBB3333"]);
    expect(filterMistakes([a, b], { ...all, query: "2026-12" }).map((m) => m.id)).toEqual(["BBBB3333"]);
    expect(filterMistakes([a, b], { ...all, query: "Nxd5" })).toEqual([]);
  });
});

describe("the library's order in the address", () => {
  it("leaves defaults out and round-trips the rest, so revision follows the library's order", () => {
    expect(filterToParams({ query: "", classification: "all", sort: "newest" })).toEqual({ q: null, class: null, sort: null });
    const f = { query: "bo", classification: "blunder" as const, sort: "oldest" as const };
    const params = new URLSearchParams(reviseHref("K7F2QD9A", f).split("?")[1]);
    expect(params.get("id")).toBe("K7F2QD9A");
    expect(filterFromParams((k) => params.get(k))).toEqual(f);
    expect(reviseHref("K7F2QD9A", { query: "", classification: "all", sort: "newest" })).toBe("/mistakes/revise?id=K7F2QD9A");
  });

  it("ignores unknown values", () => {
    const params = new URLSearchParams("class=brilliant&sort=sideways");
    expect(filterFromParams((k) => params.get(k))).toEqual({ query: "", classification: "all", sort: "newest" });
  });
});

/** A small stand-in for the API's mistake routes, with the same per-player keys. */
function fakeApi() {
  const games = new Set<string>();
  const mistakes = new Map<string, Record<string, unknown>>();
  const revisions = new Map<string, { mistakeId: string; result: string }>();
  const calls: string[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const path = decodeURIComponent(new URL(url).pathname);
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push(`${method} ${path}`);
    const json = (status: number, value: unknown) => new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
    let m: RegExpMatchArray | null;
    if ((m = path.match(/^\/api\/v1\/games\/(.+)$/)) && method === "PUT") {
      games.add(m[1]);
      return json(200, { ok: true });
    }
    if (path === "/api/v1/mistakes" && method === "GET") return json(200, { mistakes: [] });
    if ((m = path.match(/^\/api\/v1\/mistakes\/(\w+)\/revisions\/(\w+)$/)) && method === "PUT") {
      if (!mistakes.has(m[1])) return json(404, { error: { code: "not_found", message: "Not found." } });
      revisions.set(m[2], { mistakeId: m[1], result: body.result });
      return json(200, { revision: {} });
    }
    if ((m = path.match(/^\/api\/v1\/mistakes\/(\w+)$/))) {
      if (method === "DELETE") {
        mistakes.delete(m[1]);
        return new Response(null, { status: 204 });
      }
      if (!games.has(body.gameId)) return json(404, { error: { code: "game_not_found", message: "Save the game first." } });
      mistakes.set(m[1], body);
      return json(200, { mistake: {} });
    }
    return json(404, { error: { code: "not_found", message: "Not found." } });
  });
  return { games, mistakes, revisions, calls, fetchMock };
}

const player = { id: "u1", email: "a@b.c", name: "Anna", image: null, tag: "AAAAAAA", guest: false };

describe("the Mistake Library in an account", () => {
  let api: ReturnType<typeof fakeApi>;
  beforeEach(() => {
    api = fakeApi();
    vi.stubGlobal("fetch", api.fetchMock);
    setAccount({ status: "user", player });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("saves, edits, revises and deletes a mistake through the API", async () => {
    await saveGame(game);
    const saved = await saveMistake(input());
    expect(api.mistakes.get(saved.id)).toMatchObject({ gameId: game.id, ply: 10, played: "f6d5", alternatives: [["c6a5"]], punishment: [], classification: "mistake" });

    // Saving the same position again changes that record instead of adding another.
    const again = await saveMistake(input({ classification: "miss", alternatives: [["c6a5"], ["f6g4"]], punishment: ["g5f7"] }));
    expect(again.id).toBe(saved.id);
    expect(api.mistakes.size).toBe(1);
    expect(api.mistakes.get(saved.id)).toMatchObject({ classification: "miss", alternatives: [["c6a5"], ["f6g4"]], punishment: ["g5f7"] });

    await recordRevision(saved.id, "partial");
    expect([...api.revisions.values()]).toEqual([{ mistakeId: saved.id, result: "partial" }]);
    expect((await findMistake(game.id, 10))?.revisions.map((r) => r.result)).toEqual(["partial"]);

    await deleteMistake(saved.id);
    expect(api.mistakes.size).toBe(0);
    expect(await listMistakes()).toEqual([]);
  });

  it("passes on the API's refusal when the game is not saved", async () => {
    await expect(saveMistake(input())).rejects.toThrow("Save the game first.");
    expect(await listMistakes()).toEqual([]);
  });
});

describe("the Mistake Library for a visitor", () => {
  it("is kept in memory, then uploaded after the game when they become a guest", async () => {
    const api = fakeApi();
    vi.stubGlobal("fetch", api.fetchMock);
    await saveGame(game);
    const saved = await saveMistake(input());
    await recordRevision(saved.id, "remembered");
    expect(api.fetchMock).not.toHaveBeenCalled();
    expect((await listMistakes()).map((m) => m.id)).toEqual([saved.id]);

    setAccount({ status: "user", player: { ...player, guest: true } });
    await uploadMemory();
    expect(api.calls.findIndex((c) => c.startsWith("PUT /api/v1/games/"))).toBeLessThan(api.calls.findIndex((c) => c.startsWith("PUT /api/v1/mistakes/")));
    expect(api.mistakes.has(saved.id)).toBe(true);
    expect([...api.revisions.values()]).toEqual([{ mistakeId: saved.id, result: "remembered" }]);
    vi.unstubAllGlobals();
  });
});
