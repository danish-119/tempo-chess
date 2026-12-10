import { describe, expect, it } from "vitest";
import { oppositeOrientation, orientationFor, resolveOrientation } from "@/lib/orientation";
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

  it("defaults to auto, including for settings saved before the preference existed", () => {
    expect(SettingsSchema.parse({}).boardOrientation).toBe("auto");
    expect(SettingsSchema.parse({ theme: "dark", showArrows: false }).boardOrientation).toBe("auto");
    expect(SettingsSchema.safeParse({ boardOrientation: "sideways" }).success).toBe(false);
  });
});
