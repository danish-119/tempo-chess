import { describe, expect, it } from "vitest";
import { gameOrientation, oppositeOrientation, orientationFor, resolveOrientation } from "@/lib/orientation";
import { SettingsSchema } from "@/lib/settings";

describe("board orientation", () => {
  it("lets each screen choose when the preference is auto", () => {
    expect(resolveOrientation("auto", "white")).toBe("white");
    expect(resolveOrientation("auto", "black")).toBe("black");
  });

  it("puts the pinned side at the bottom whatever the screen would choose", () => {
    for (const natural of ["white", "black"] as const) {
      expect(resolveOrientation("white", natural)).toBe("white");
      expect(resolveOrientation("black", natural)).toBe("black");
    }
  });

  it("flips and maps colours", () => {
    expect(oppositeOrientation("white")).toBe("black");
    expect(oppositeOrientation("black")).toBe("white");
    expect(orientationFor("w")).toBe("white");
    expect(orientationFor("b")).toBe("black");
  });

  it("puts the linked player's side at the bottom of their games, and White in anyone else's", () => {
    expect(gameOrientation("danish-119", { white: "Anna", black: "Danish-119" })).toBe("black");
    expect(gameOrientation("Danish-119", { white: "danish-119", black: "Anna" })).toBe("white");
    expect(gameOrientation("danish-119", { white: "Anna", black: "Bo" })).toBe("white");
    expect(gameOrientation("", { white: "Anna", black: "" })).toBe("white");
  });

  it("defaults to auto and no linked account, including for settings saved before these existed", () => {
    expect(SettingsSchema.parse({}).boardOrientation).toBe("auto");
    expect(SettingsSchema.parse({}).chessComLinked).toBe("");
    // An older saved username was only the last search; it does not become the linked account.
    expect(SettingsSchema.parse({ theme: "dark", chessComUsername: "someone" }).chessComLinked).toBe("");
    expect(SettingsSchema.safeParse({ boardOrientation: "sideways" }).success).toBe(false);
  });
});
