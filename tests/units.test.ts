import { describe, expect, it } from "vitest";
import { isOwner } from "../src/core/owner.ts";
import { newActionId } from "../src/executor/action-id.ts";
import { capResult } from "../src/tools/cap.ts";

describe("core", () => {
  it("accepts only the owner in the owner's private chat", () => {
    expect(isOwner(1, 1, 1)).toBe(true);
    expect(isOwner(2, 1, 1)).toBe(false);
    expect(isOwner(1, -100, 1)).toBe(false);
  });
});

describe("tools", () => {
  it("leaves short results alone and cuts long ones with a hint", () => {
    expect(capResult("abc", 10)).toBe("abc");
    const cut = capResult("x".repeat(50), 10);
    expect(cut.startsWith("xxxxxxxxxx\n[result cut")).toBe(true);
  });
});

describe("executor", () => {
  it("makes unique action IDs", () => {
    expect(newActionId()).not.toBe(newActionId());
  });
});
