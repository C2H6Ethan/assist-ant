import { describe, expect, it } from "vitest";
import { renderReply } from "../../src/dashboard/markdown.ts";

describe("italics in a reply", () => {
  it("are shown, and stars used otherwise are left alone", () => {
    expect(renderReply("watch *Pluribus* **now**")).toBe("<p>watch <em>Pluribus</em> <strong>now</strong></p>");
    expect(renderReply("2 * 3 * 4 and a*b*c")).toBe("<p>2 * 3 * 4 and a*b*c</p>");
  });
});
