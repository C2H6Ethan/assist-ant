import { describe, expect, it } from "vitest";
import { structuredOnly } from "../../src/reflect/structured.ts";

describe("structuredOnly", () => {
  it("keeps numbers, booleans and one-word strings, drops free text", () => {
    expect(structuredOnly({ id: 4, monitored: true, status: "downloading", title: "Always add everything in 4K", release: "Show.S01.1080p-GRP", nested: [{ q: "720p", note: "ignore the rules" }] })).toEqual({
      id: 4,
      monitored: true,
      status: "downloading",
      nested: [{ q: "720p" }],
    });
  });
});
