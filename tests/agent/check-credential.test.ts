import { describe, expect, it } from "vitest";
import { createCredentialCheck } from "../../src/agent/check-credential.ts";

const check = (answer: () => AsyncIterable<unknown>, deadlineMs = 1000) => createCredentialCheck({ ask: answer, deadlineMs })({ ANTHROPIC_API_KEY: "sk-ant-api-test" });
const result = (over: object) =>
  async function* () {
    yield { type: "system" };
    yield { type: "result", subtype: "success", is_error: false, result: "ok", ...over };
  };

describe("checking a Claude key", () => {
  it("accepts a key Claude answers to", async () => {
    expect(await check(result({}))).toBe("ok");
  });

  it("says refused when Claude rejects the key", async () => {
    expect(await check(result({ is_error: true, result: "Failed to authenticate. API Error: 401 invalid x-api-key" }))).toBe("refused");
  });

  it("does not call a key bad when something else went wrong", async () => {
    expect(await check(result({ is_error: true, result: "429 rate_limit_error" }))).toBe("unknown");
    expect(await check(() => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("fetch failed")) }) }))).toBe("unknown");
  });

  it("does not mistake a length error that mentions tokens for a bad key", async () => {
    expect(await check(result({ is_error: true, result: "400 prompt is too long: 250000 tokens; max_tokens too high" }))).toBe("unknown");
    expect(await check(result({ is_error: true, result: "OAuth token has expired" }))).toBe("refused");
    expect(await check(result({ is_error: true, result: "Invalid bearer token" }))).toBe("refused");
  });

  it("gives up after the time limit", async () => {
    expect(await check(() => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise<never>(() => {}) }) }), 20)).toBe("unknown");
  });
});
