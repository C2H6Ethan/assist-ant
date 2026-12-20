import { describe, expect, it } from "vitest";
import { createRefusal } from "../../src/dashboard/refuse.ts";

describe("who the Dashboard never answers", () => {
  it("refuses the browser's container, also while its name cannot be looked up", async () => {
    let up = true;
    const refused = createRefusal("browser", async () => {
      if (!up) throw new Error("no such name");
      return ["10.0.0.7"];
    });
    expect(await refused("10.0.0.7")).toBe(true);
    expect(await refused("::ffff:10.0.0.7")).toBe(true);
    expect(await refused("10.0.0.1")).toBe(false);
    up = false;
    expect(await refused("10.0.0.7")).toBe(true);
  });
});
