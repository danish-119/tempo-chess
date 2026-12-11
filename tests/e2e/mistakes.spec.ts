import { expect, type Page, test } from "@playwright/test";
import { apiUp, clearRateLimits, signedInPlayer } from "./local-api";

/**
 * The Mistake Library, end to end with the local API: save a mistake from a game's review, find it in the library,
 * revise it with every answer hidden until revealed, record the attempt, edit and delete it; and another player
 * cannot open it. Also: a linked Chess.com account decides the board orientation of the player's games. Needs the local API (see
 * account.spec.ts).
 */
const PGN = `[Event "Mistake library"]
[White "Anna"]
[Black "Bo"]
[Result "*"]

1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 *`;

/** The square drawn first (top-left): a8 when White is at the bottom, h1 when Black is. */
const topLeft = (page: Page, board: string) => page.locator(`#${board}-board [data-square]`).first().getAttribute("data-square");

async function openGame(page: Page, pgn = PGN): Promise<string> {
  await page.goto("/review");
  await page.getByRole("tab", { name: "Paste PGN / link" }).click();
  await page.getByLabel("PGN or game link").fill(pgn);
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
    await expect(dialog).toContainText("Black to move · played Nxd5");
    const save = dialog.getByRole("button", { name: "Save to Mistake Library" });
    await expect(save).toBeDisabled();
    const type = async (san: string) => {
      await dialog.getByLabel("Type a move").fill(san);
      await dialog.getByRole("button", { name: "Play", exact: true }).click();
      await expect(dialog.getByLabel("Type a move")).toHaveValue("");
    };
    // A better line of three moves.
    for (const san of ["Na5", "Bb5+", "c6"]) await type(san);
    const better = dialog.getByRole("list", { name: "Better lines" });
    await expect(better).toContainText("5… Na5 6. Bb5+ c6");
    // How the opponent punishes the move played, as a line after it.
    await dialog.getByRole("button", { name: "Play it out" }).click();
    for (const san of ["Nxf7", "Kxf7", "Qf3+"]) await type(san);
    await expect(dialog.getByRole("group", { name: "How the opponent punishes it", exact: true })).toContainText("5… Nxd5 6. Nxf7 Kxf7 7. Qf3+");
    // Going back in a line and playing another move replaces the rest of it.
    await dialog.getByRole("button", { name: "How the opponent punishes it: show the board after Kxf7" }).click();
    await type("Qe2");
    await expect(dialog.getByRole("group", { name: "How the opponent punishes it", exact: true })).toContainText("6. Nxf7 Kxf7 7. Qe2");
    await dialog.getByRole("button", { name: "Take back the last move" }).click();
    await type("Qf3+");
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
    for (const hidden of ["Nxd5", "Nxf7", "Na5", "Mistake"]) await expect(panel.getByText(hidden, { exact: true })).toHaveCount(0);

    // Each answer is revealed on its own: the move played comes with how it is punished.
    await page.getByRole("button", { name: "Reveal your classification" }).click();
    await expect(panel.getByText("Mistake", { exact: true })).toBeVisible();
    await expect(panel.getByText("Nxd5", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Reveal the move you played" }).click();
    await expect(panel.getByText("Nxd5", { exact: true }).first()).toBeVisible();
    await expect(panel.getByText("Qf3+", { exact: true })).toBeVisible();
    await expect(panel.getByText("Na5", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Reveal your better line" }).click();
    await expect(page.getByRole("list", { name: "Your better lines" })).toContainText("5… Na5 6. Bb5+ c6");
    // A revealed line can be stepped through on the board.
    await page.getByRole("button", { name: "Better line 1: show the board after Bb5+" }).click();
    await expect(page.locator('#tempo-revise-board [data-square="b5"] [data-piece]')).toHaveCount(1);
    const player = page.getByRole("group", { name: "Line on the board" });
    await expect(player).toContainText("move 2 of 3");
    await player.getByRole("button", { name: "One move forward" }).click();
    await expect(player).toContainText("move 3 of 3");
    // Playing a line from the start: the board plays its moves one by one.
    await page.getByRole("button", { name: "Play how it is punished on the board" }).click();
    await expect(player).toContainText("How it is punished");
    await expect(player).toContainText("move 4 of 4", { timeout: 15_000 });
    await expect(page.locator('#tempo-revise-board [data-square="f3"] [data-piece]')).toHaveCount(1); // 7. Qf3+
    await expect(player.getByRole("button", { name: "Play the line again" })).toBeVisible();
    // The arrow keys step through it.
    await player.getByRole("button", { name: "Start of the line" }).click();
    await expect(player).toContainText("move 0 of 4");
    await page.keyboard.press("ArrowRight");
    await expect(player).toContainText("move 1 of 4");
    await player.getByRole("button", { name: "Back to the position" }).click();
    await expect(player).toHaveCount(0);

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
    await expect(edit.getByRole("list", { name: "Better lines" })).toContainText("Na5");
    await expect(edit.getByRole("group", { name: "How the opponent punishes it", exact: true })).toContainText("Qf3+");
    await edit.getByRole("button", { name: "New line" }).click();
    await edit.getByLabel("Type a move").fill("Ng4");
    await edit.getByRole("button", { name: "Play", exact: true }).click();
    await expect(edit.getByRole("list", { name: "Better lines" }).getByRole("listitem")).toHaveCount(2);
    // The engine checks the position on the board while saving; nothing from it is saved.
    await edit.getByRole("button", { name: "Off" }).click();
    await expect(edit.getByTestId("engine-check")).toContainText(/better by|About equal|mates in/, { timeout: 90_000 });
    await edit.getByText("Miss", { exact: true }).click();
    await edit.getByRole("button", { name: "Save changes" }).click();
    await expect(edit).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("list", { name: "Saved mistakes" }).getByRole("listitem").first()).toContainText("Miss");
    await expect(page.getByRole("list", { name: "Saved mistakes" })).toContainText("revised 1×");

    // Delete.
    await page.getByRole("button", { name: `Delete #${id}` }).click();
    await page.getByRole("dialog", { name: "Delete this mistake?" }).getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("No saved mistakes yet")).toBeVisible();
    await page.reload();
    await expect(page.getByText("No saved mistakes yet")).toBeVisible();
    await page.context().close();
  });

  test("a linked Chess.com account puts the player's side at the bottom of their games; flipping is for that board only", async ({ browser }) => {
    const { page } = await signedInPlayer(browser, "Flo");
    // Chess.com is not reached from the tests: "bobby" exists there, anyone else does not.
    await page.route("https://api.chess.com/pub/player/**", (route) => {
      const name = new URL(route.request().url()).pathname.split("/").pop();
      return name === "bobby"
        ? route.fulfill({ json: { username: "bobby", url: "https://www.chess.com/member/bobby" } })
        : route.fulfill({ status: 404, json: { code: 0, message: "not found" } });
    });
    const gameId = await openGame(page, PGN.replace('[Black "Bo"]', '[Black "Bobby"]')); // Anna (White) vs Bobby (Black)
    const game = `/analyze?game=${encodeURIComponent(gameId)}&ply=4`;

    // Not linked: White at the bottom.
    await page.goto(game);
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("a8");

    // Link the account on the Account page; the name is checked with Chess.com first.
    await page.goto("/account");
    await page.getByRole("button", { name: "Link Chess.com" }).click();
    await page.getByLabel("Chess.com username").fill("nobody-here");
    await page.getByRole("button", { name: "Link", exact: true }).click();
    await expect(page.getByRole("region", { name: "Your Chess.com account" }).getByRole("alert")).toContainText("no player with that username");
    await page.getByLabel("Chess.com username").fill("https://www.chess.com/member/Bobby");
    await page.getByRole("button", { name: "Link", exact: true }).click();
    await expect(page.getByText("Linked to bobby.")).toBeVisible();
    await page.waitForTimeout(1000); // settings are saved 400 ms after a change

    // Bobby's game now has Black at the bottom, on this visit and the next.
    await page.goto(game);
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("h1");
    await expect(page.getByText(/Move 2 · White to move/)).toBeVisible(); // the position is unchanged

    // Flipping turns only this board, and is not remembered.
    await page.getByRole("button", { name: "Flip board (F)" }).click();
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("a8");
    await page.keyboard.press("f");
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("h1");
    await page.keyboard.press("f");
    await page.goto("/editor");
    await expect.poll(() => topLeft(page, "tempo-editor")).toBe("a8");
    await page.goto(game);
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("h1");

    // Searching for games starts with the linked name, and a search does not change it.
    await page.goto("/review");
    await expect(page.getByLabel(/Chess.com username/)).toHaveValue("bobby");

    // Unlinked: White at the bottom again.
    await page.goto("/account");
    await page.getByRole("button", { name: "Unlink" }).click();
    await expect(page.getByRole("button", { name: "Link Chess.com" })).toBeVisible();
    await page.waitForTimeout(1000);
    await page.goto(game);
    await expect.poll(() => topLeft(page, "tempo-board")).toBe("a8");
    await page.context().close();
  });

  test("a game can be deleted from Your games; mistakes saved from it are kept", async ({ browser }) => {
    const { page } = await signedInPlayer(browser, "Dina");
    const gameId = await openGame(page);
    await page.goto(`/analyze?game=${encodeURIComponent(gameId)}&ply=10`);
    await page.getByRole("button", { name: "Save as mistake" }).click();
    const dialog = page.getByRole("dialog", { name: "Save as mistake" });
    for (const san of ["Na5", "Bb5+"]) {
      await dialog.getByLabel("Type a move").fill(san);
      await dialog.getByRole("button", { name: "Play", exact: true }).click();
      await expect(dialog.getByLabel("Type a move")).toHaveValue("");
    }
    await dialog.getByRole("button", { name: "Play it out" }).click();
    await dialog.getByLabel("Type a move").fill("Nxf7");
    await dialog.getByRole("button", { name: "Play", exact: true }).click();
    await dialog.getByText("Blunder", { exact: true }).click();
    await dialog.getByRole("button", { name: "Save to Mistake Library" }).click();
    await expect(dialog).toHaveCount(0);

    await page.goto("/review");
    const games = page.getByRole("list", { name: "Your games" });
    await expect(games.getByRole("listitem")).toHaveCount(1);
    // Cancel keeps it.
    await games.getByRole("button", { name: "Delete Anna vs Bo" }).click();
    await page.getByRole("dialog", { name: "Delete this game?" }).getByRole("button", { name: "Cancel" }).click();
    await expect(games.getByRole("listitem")).toHaveCount(1);
    // Delete removes it, also after a reload.
    await games.getByRole("button", { name: "Delete Anna vs Bo" }).click();
    await page.getByRole("dialog", { name: "Delete this game?" }).getByRole("button", { name: "Delete" }).click();
    await expect(page.getByText("Anna vs Bo deleted.")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: /Your games/ })).toHaveCount(0);

    // The mistake is still in the library, without a link to the game.
    await page.goto("/mistakes");
    const item = page.getByRole("list", { name: "Saved mistakes" }).getByRole("listitem").first();
    await expect(item).toContainText("Anna vs Bo (game no longer saved)");
    await expect(item.getByRole("link", { name: "Anna vs Bo" })).toHaveCount(0);
    // It is complete without the game: the position, the move, how it is punished and the better line.
    await item.getByRole("link", { name: "Revise", exact: true }).click();
    await expect(page.getByText("Black to move · Move 5…")).toBeVisible();
    await page.getByRole("button", { name: "Reveal the move you played" }).click();
    await expect(page.getByRole("complementary", { name: "Revision" })).toContainText("5… Nxd5 6. Nxf7");
    await page.getByRole("button", { name: "Reveal your better line" }).click();
    await expect(page.getByRole("list", { name: "Your better lines" })).toContainText("5… Na5 6. Bb5+");
    await expect(page.getByText("The game is no longer saved; this position is kept.")).toBeVisible();
    await page.context().close();
  });
});
