import { describe, expect, it } from "vitest";
import { classifyFailure, failureMessage } from "../../src/agent/failure.ts";

describe("failure classes", () => {
  it("recognises a reached usage limit", () => {
    expect(classifyFailure("Claude usage limit reached. Your limit will reset at 5pm")).toBe("usage_limit");
    expect(classifyFailure("429 rate_limit_error")).toBe("usage_limit");
  });
  it("recognises a missing or bad credential", () => {
    expect(classifyFailure("Invalid API key · Please run /login")).toBe("not_connected");
    expect(classifyFailure("401 authentication_error")).toBe("not_connected");
  });
  it("treats anything else as unknown", () => {
    expect(classifyFailure("boom")).toBe("other");
    expect(classifyFailure(undefined)).toBe("other");
  });
  it("goes by the error code Claude gives, whatever the words say", () => {
    expect(classifyFailure({ code: "rate_limit", text: "You've hit your 5-hour limit · resets 7:50pm (UTC)" })).toBe("usage_limit");
    expect(classifyFailure({ status: 429 })).toBe("usage_limit");
    expect(classifyFailure({ code: "billing_error" })).toBe("account");
    expect(classifyFailure({ code: "overloaded" })).toBe("busy");
    expect(classifyFailure({ status: 529 })).toBe("busy");
    expect(classifyFailure({ code: "authentication_failed" })).toBe("not_connected");
    expect(classifyFailure({ subtype: "error_max_turns" })).toBe("too_big");
    expect(classifyFailure({ subtype: "error_max_budget_usd" })).toBe("too_big");
  });
  it("says when the limit resets, in the owner's time zone, with the day if it is not today", () => {
    const now = Date.parse("2026-12-19T17:34:00Z");
    const at = (iso: string) => failureMessage("usage_limit", { resetsAt: Date.parse(iso) / 1000, now, timeZone: "Europe/Zurich" });
    expect(at("2026-12-19T19:50:00Z")).toBe("Your Claude usage limit is reached. It resets at 20:50.");
    expect(at("2026-12-22T08:00:00Z")).toBe("Your Claude usage limit is reached. It resets on Tue 22 Dec at 09:00.");
  });
  it("gives plain words for each class and never repeats the raw text", () => {
    expect(failureMessage("usage_limit")).toMatch(/usage limit/i);
    expect(failureMessage("not_connected")).toMatch(/not connected to Claude/i);
    for (const kind of ["account", "busy", "too_big"]) expect(failureMessage(kind)).not.toBe(failureMessage("other"));
    expect(failureMessage("other")).toBe("Something went wrong while answering. Please try again.");
  });
});
