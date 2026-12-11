import { zValidator } from "@hono/zod-validator";
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { Hono } from "hono";
import { z } from "zod";
import { game, mistake, mistakeRevision } from "../db/schema";
import { ApiError } from "../errors";
import { CLASSIFICATIONS, MAX_ALTERNATIVES, MAX_LINE_MOVES, RECALL_RESULTS, UCI_PATTERN, checkPosition, readLines } from "../mistakes";
import type { AppEnv } from "../types";

/**
 * The player's Mistake Library: positions they saved from their own games, with the move they played, how the
 * opponent punishes it, the better lines they recorded and their own classification, plus every attempt at recalling them. Needs a signed-in player
 * (see the `requireUser` middleware in index.ts); every query is limited to that player's rows, so nobody can read
 * or change another player's records.
 *
 * Writes are idempotent (the app chooses the ids), so a retried save never creates a second record.
 */
const MAX_MISTAKES = 2000;
const MAX_REVISIONS_PER_MISTAKE = 1000;

const id = z.string().regex(/^[A-Za-z0-9_-]{4,40}$/);
const idParam = z.object({ id });
const revisionParam = z.object({ id, revisionId: id });
const uci = z.string().regex(UCI_PATTERN);
const text = z.string().trim().max(100);
/** A time sent by the app (a save made offline is sent later): never in the future. */
const when = z.number().int().positive().optional();

const mistakeBody = z.object({
  gameId: z.string().min(1).max(100),
  ply: z.number().int().min(1).max(2000),
  fen: z.string().min(10).max(100),
  played: uci,
  // Lines of moves; a list of single moves (as the app sent before lines existed) reads as one-move lines.
  alternatives: z.preprocess(
    (v) => (Array.isArray(v) ? v.map((l) => (typeof l === "string" ? [l] : l)) : v),
    z.array(z.array(uci).min(1).max(MAX_LINE_MOVES)).min(1).max(MAX_ALTERNATIVES),
  ),
  punishment: z.array(uci).max(MAX_LINE_MOVES).default([]),
  classification: z.enum(CLASSIFICATIONS),
  game: z.object({ white: text, black: text, date: text.optional(), result: text.optional() }),
  createdAt: when,
});

const revisionBody = z.object({ result: z.enum(RECALL_RESULTS), at: when });

type MistakeRow = typeof mistake.$inferSelect;
type RevisionRow = typeof mistakeRevision.$inferSelect;

function toJson(row: MistakeRow, revisions: RevisionRow[]) {
  return {
    id: row.id,
    gameId: row.gameId,
    ply: row.ply,
    fen: row.fen,
    side: row.side,
    moveNumber: row.moveNumber,
    played: { uci: row.playedUci, san: row.playedSan },
    punishment: JSON.parse(row.punishment) as { uci: string; san: string }[],
    alternatives: readLines(row.alternatives),
    classification: row.classification,
    game: JSON.parse(row.gameInfo) as { white: string; black: string; date?: string; result?: string },
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
    revisions: revisions.map((r) => ({ id: r.id, result: r.result, at: r.at.getTime() })),
  };
}

const past = (ms: number | undefined, now: Date) => (ms && ms < now.getTime() ? new Date(ms) : now);

export const mistakes = new Hono<AppEnv>()
  .get("/", async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.var.user.id;
    const [rows, revisions] = await Promise.all([
      db.select().from(mistake).where(eq(mistake.userId, userId)).orderBy(desc(mistake.createdAt)),
      db.select().from(mistakeRevision).where(eq(mistakeRevision.userId, userId)).orderBy(asc(mistakeRevision.at)),
    ]);
    const byMistake = new Map<string, RevisionRow[]>();
    for (const r of revisions) byMistake.set(r.mistakeId, [...(byMistake.get(r.mistakeId) ?? []), r]);
    return c.json({ mistakes: rows.map((r) => toJson(r, byMistake.get(r.id) ?? [])) });
  })

  // Create or change a record.
  .put("/:id", zValidator("param", idParam), zValidator("json", mistakeBody), async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.var.user.id;
    const { id: mistakeId } = c.req.valid("param");
    const body = c.req.valid("json");
    const checked = checkPosition(body.fen, body.played, body.alternatives, body.punishment);
    if (typeof checked === "string") throw new ApiError(400, "invalid_position", checked);

    const [existing] = await db.select().from(mistake).where(and(eq(mistake.userId, userId), eq(mistake.id, mistakeId)));
    if (existing && (existing.gameId !== body.gameId || existing.ply !== body.ply)) {
      throw new ApiError(400, "invalid_body", "A saved mistake cannot move to another position.");
    }
    if (!existing) {
      // A new record must come from one of the player's own saved games, once per position.
      const [owned] = await db.select({ id: game.id }).from(game).where(and(eq(game.userId, userId), eq(game.id, body.gameId)));
      if (!owned) throw new ApiError(404, "game_not_found", "Save the game first, then save its mistakes.");
      const [same] = await db
        .select({ id: mistake.id })
        .from(mistake)
        .where(and(eq(mistake.userId, userId), eq(mistake.gameId, body.gameId), eq(mistake.ply, body.ply), ne(mistake.id, mistakeId)));
      if (same) throw new ApiError(409, "duplicate", "This position is already in your Mistake Library.");
      const [{ count }] = await db.select({ count: sql<number>`count(*)` }).from(mistake).where(eq(mistake.userId, userId));
      if (count >= MAX_MISTAKES) throw new ApiError(409, "limit_reached", `You can keep up to ${MAX_MISTAKES} mistakes. Delete some to save more.`);
    }

    const now = new Date();
    const values = {
      fen: checked.fen,
      side: checked.side,
      moveNumber: checked.moveNumber,
      playedUci: checked.played.uci,
      playedSan: checked.played.san,
      alternatives: JSON.stringify(checked.alternatives),
      punishment: JSON.stringify(checked.punishment),
      classification: body.classification,
      gameInfo: JSON.stringify(body.game),
      updatedAt: now,
    };
    const [row] = await db
      .insert(mistake)
      .values({ ...values, id: mistakeId, userId, gameId: body.gameId, ply: body.ply, createdAt: past(body.createdAt, now) })
      .onConflictDoUpdate({ target: [mistake.userId, mistake.id], set: values })
      .returning();
    const revisions = await db
      .select()
      .from(mistakeRevision)
      .where(and(eq(mistakeRevision.userId, userId), eq(mistakeRevision.mistakeId, mistakeId)))
      .orderBy(asc(mistakeRevision.at));
    return c.json({ mistake: toJson(row, revisions) });
  })

  .delete("/:id", zValidator("param", idParam), async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.var.user.id;
    const { id: mistakeId } = c.req.valid("param");
    // Its revisions go with it (foreign key); deleted explicitly too, in case foreign keys are ever off.
    await db.batch([
      db.delete(mistakeRevision).where(and(eq(mistakeRevision.userId, userId), eq(mistakeRevision.mistakeId, mistakeId))),
      db.delete(mistake).where(and(eq(mistake.userId, userId), eq(mistake.id, mistakeId))),
    ]);
    return c.body(null, 204);
  })

  // Record one recall attempt (the id is chosen by the app, so a retry records it once).
  .put("/:id/revisions/:revisionId", zValidator("param", revisionParam), zValidator("json", revisionBody), async (c) => {
    const db = drizzle(c.env.DB);
    const userId = c.var.user.id;
    const { id: mistakeId, revisionId } = c.req.valid("param");
    const { result, at } = c.req.valid("json");
    const [owned] = await db.select({ id: mistake.id }).from(mistake).where(and(eq(mistake.userId, userId), eq(mistake.id, mistakeId)));
    if (!owned) throw new ApiError(404, "not_found", "That mistake was not found.");
    const [{ count }] = await db
      .select({ count: sql<number>`count(*)` })
      .from(mistakeRevision)
      .where(and(eq(mistakeRevision.userId, userId), eq(mistakeRevision.mistakeId, mistakeId)));
    if (count >= MAX_REVISIONS_PER_MISTAKE) throw new ApiError(409, "limit_reached", "This mistake has as many revisions as can be kept.");
    const now = new Date();
    const [row] = await db
      .insert(mistakeRevision)
      .values({ id: revisionId, userId, mistakeId, result, at: past(at, now) })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      const [same] = await db.select().from(mistakeRevision).where(and(eq(mistakeRevision.userId, userId), eq(mistakeRevision.id, revisionId)));
      if (!same || same.mistakeId !== mistakeId) throw new ApiError(409, "conflict", "That revision id is already used.");
      return c.json({ revision: { id: same.id, result: same.result, at: same.at.getTime() } });
    }
    return c.json({ revision: { id: row.id, result: row.result, at: row.at.getTime() } });
  });
