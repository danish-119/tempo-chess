import { expect, type Page, test } from "@playwright/test";
import { apiUp, clearRateLimits, signedInPlayer } from "./local-api";

/**
 * The Mistake Library, end to end with the local API: save a mistake from a game's review, find it in the library,
 * revise it with every answer hidden until revealed, record the attempt, edit and delete it; and another player
 * cannot open it. Also: the board orientation is remembered across viewing screens. Needs the local API (see
 * account.spec.ts).
 */
const PGN = `[Event "Mistake library"]
[White "Anna"]
[Black "Bo"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 *`;

/** The square drawn first (top-left): a8 when White is at the bottom, h1 when Black is. */
const topLeft = (page: Page, board: string) => page.locator(`#${board}-board [data-square]`).first().getAttribute("data-square");

async function openGame(page: Page): Promise<string> {
  await page.goto("/review");
  await page.getByRole("tab", { name: "Paste PGN / link" }).click();
  await page.getByLabel("PGN or game link").fill(PGN);
  await page.getByRole("button", { name: "Load game" }).click();
  await page.waitForURL(/\/analyze\?game=/);
  return new URL(page.url()).searchParams.get("game")!;
}

test.describe("Mistake Library", () => {
  test.beforeAll(async () => {
    test.skip(!(await apiUp()), "the local API is not running");
    clearRateLimits();
  });
  test.setTimeout(180_000);

  test("save from review, revise with answers hidden, record, edit, delete; private to the player", async ({ browser }) => {
    const { page } = await signedInPlayer(browser, "Mira");
    const gameId = await openGame(page);

    // At the start there is no move to save.
    await expect(page.getByRole("button", { name: "Save as mistake" })).toBeDisabled();
    // Step to Black's 5...Nxd5 (ply 10) and save it.
    await page.goto(`/analyze?game=${encodeURIComponent(gameId)}&ply=10`);
    await page.getByRole("button", { name: "Save as mistake" }).click();
    const dialog = page.getByRole("dialog", { name: "Save as mistake" });
    await expect(dialog.getByText("Played:")).toContainText("Nxd5");
    const save = dialog.getByRole("button", { name: "Save to Mistake Library" });
    await expect(save).toBeDisabled();
    await dialog.getByLabel("Type a better move").fill("Nxd5");
    await dialog.getByRole("button", { name: "Add" }).click();
    await expect(dialog.getByRole("alert")).toContainText("is the move that was played");
    await dialog.getByLabel("Type a better move").fill("Na5");
    await dialog.getByRole("button", { name: "Add" }).click();
    await expect(dialog.getByRole("list", { name: "Better moves" })).toContainText("Na5");
    await expect(save).toBeDisabled(); // a classification is still needed: nothing is chosen for the player
    await dialog.getByText("Mistake", { exact: true }).click();
    await save.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Edit saved mistake" })).toBeVisible();

    // The library lists it without its moves.
    await page.goto("/mistakes");
    const list = page.getByRole("list", { name: "Saved mistakes" });
    await expect(list.getByRole("listitem")).toHaveCount(1);
    const item = list.getByRole("listitem").first();
    await expect(item).toContainText("Move 5…");
    await expect(item).toContainText("Anna vs Bo");
    await expect(item).toContainText("not revised yet");
    await expect(item).not.toContainText("Nxd5");
    await expect(item).not.toContainText("Na5");
    const id = ((await item.locator(".font-mono").first().textContent()) ?? "").replace("#", "");
    expect(id).toMatch(/^[A-Z2-9]{8}$/);

    // Filter and search.
    await page.getByRole("radio", { name: "Blunder" }).click();
    await expect(page.getByText("No saved mistakes match.")).toBeVisible();
    await page.getByRole("radio", { name: "All" }).click();
    await page.getByPlaceholder("Search by #id, player or date").fill("Nxd5");
    await expect(page.getByText("No saved mistakes match.")).toBeVisible();
    await page.getByPlaceholder("Search by #id, player or date").fill(`#${id.slice(0, 4)}`);
    await expect(list.getByRole("listitem")).toHaveCount(1);

    // Revise: only the position, the side to move and the move number at first.
    await item.getByRole("link", { name: "Revise", exact: true }).click();
    await page.waitForURL(/\/mistakes\/revise\?/);
    const panel = page.getByRole("complementary", { name: "Revision" });
    await expect(panel).toContainText("What should Black play?");
    await expect(page.getByText("Black to move · Move 5…")).toBeVisible();
    for (const hidden of ["Nxd5", "Na5", "Mistake"]) await expect(panel.getByText(hidden, { exact: true })).toHaveCount(0);

    // Each answer is revealed on its own.
    await page.getByRole("button", { name: "Reveal your classification" }).click();
    await expect(panel.getByText("Mistake", { exact: true })).toBeVisible();
    await expect(panel.getByText("Nxd5", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Reveal the move you played" }).click();
    await expect(panel.getByText("Nxd5", { exact: true })).toBeVisible();
    await expect(panel.getByText("Na5", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Reveal your better move" }).click();
    await expect(panel.getByText("Na5", { exact: true })).toBeVisible();

    // Record the attempt; it is kept.
    await page.getByRole("button", { name: "Partly remembered" }).click();
    await expect(panel.getByText("Recorded.")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("list", { name: "Past revisions, newest first" })).toContainText("Partly remembered");
    await expect(panel.getByText("Na5", { exact: true })).toHaveCount(0); // hidden again on a new visit

    // Another player cannot open it.
    const other = await signedInPlayer(browser, "Otto");
    await other.page.goto(`/mistakes/revise?id=${id}`);
    await expect(other.page.getByText("Mistake not found")).toBeVisible();
    await other.page.goto("/mistakes");
    await expect(other.page.getByText("No saved mistakes yet")).toBeVisible();
    await other.page.context().close();

    // Edit: another better move and a new classification.
    await page.goto("/mistakes");
    await page.getByRole("button", { name: `Edit #${id}` }).click();
    const edit = page.getByRole("dialog", { name: "Edit saved mistake" });
    await expect(edit.getByRole("list", { name: "Better moves" })).toContainText("Na5");
    await edit.getByLabel("Type a better move").fill("Ng4");
    await edit.getByRole("button", { name: "Add" }).click();
    await edit.getByText("Blunder", { exact: true }).click();
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("list", { name: "Saved mistakes" }).getByRole("listitem").first()).toContainText("Blunder");
    await expect(page.getByRole("list", { name: "Saved mistakes" })).toContainText("revised 1×");

    // Delete.
    await page.getByRole("button", { name: `Delete #${id}` }).click();
    await page.getByRole("dialog", { name: "Delete this mistake?" }).getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("No saved mistakes yet")).toBeVisible();
    await page.reload();
    await expect(page.getByText("No saved mistakes yet")).toBeVisible();
    await page.context().close();
  });

  test("the board orientation is remembered across viewing screens and visits, without changing the game", async ({ browser }) => {
    const { page } = await signedInPlayer(browser, "Flo");
    const gameId = await openGame(page);
    await page.goto(`/analyze?game=${encodeURIComponent(gameId)}&ply=4`);
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("a8");
    await page.getByRole("button", { name: "Flip board (F)" }).click();
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("h1");
    // The position is unchanged.
    await expect(page.getByText(/Move 2 · White to move/)).toBeVisible();

    // Another viewing screen, and a new visit, keep Black at the bottom (settings are saved 400 ms after a change).
    await page.waitForTimeout(1000);
    await page.goto("/editor");
    await expect.poll(() => topLeft(page, "tempo-editor")).toBe("h1");
    await page.goto(`/analyze?game=${encodeURIComponent(gameId)}&ply=4`);
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("h1");

    // Pressing F flips back.
    await page.keyboard.press("f");
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("a8");
    await page.context().close();
  });
});
