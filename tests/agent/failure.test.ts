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
  it("gives plain words for each class and never repeats the raw text", () => {
    expect(failureMessage("usage_limit")).toMatch(/usage limit/i);
    expect(failureMessage("not_connected")).toMatch(/not connected to Claude/i);
    expect(failureMessage("other")).toBe("Something went wrong while answering. Please try again.");
  });
});
