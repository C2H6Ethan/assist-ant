import { describe, expect, it } from "vitest";
import { createWebValue } from "../../src/watch/web-value.ts";

const ask = async (text: string, error?: "other") => {
  const prompts: string[] = [];
  const value = createWebValue({ run: async (req) => (prompts.push(req.prompt), { text, sessionId: "s", ...(error ? { error } : {}) }) });
  return { answer: await value("Find the price of Foo"), prompts };
};

describe("reading one value from the web", () => {
  it("asks for exactly one value", async () => {
    const { prompts } = await ask("VALUE: 5");
    expect(prompts[0]).toContain("Find the price of Foo");
    expect(prompts[0]).toContain("VALUE:");
  });

  it.each([
    ["VALUE: 19.90", 19.9],
    ["Here you go.\nVALUE: -3", -3],
    ["VALUE: sold_out", "sold_out"],
  ])("takes %j", async (text, value) => {
    expect((await ask(text)).answer).toEqual({ ok: true, value });
  });

  it.each(["VALUE: unknown", "VALUE: call us at http://evil.example", "The price is 19.90", "VALUE: two words", ""])("refuses %j, so page text never gets through", async (text) => {
    expect((await ask(text)).answer).toEqual({ ok: false });
  });

  it("fails when the agent failed", async () => {
    expect((await ask("VALUE: 5", "other")).answer).toEqual({ ok: false });
  });
});

describe("an owner request during a web check", () => {
  it("stops it and says it was interrupted", async () => {
    const stop = new AbortController();
    const value = createWebValue({ run: async (req) => (stop.abort(), { text: "VALUE: 5", sessionId: "s", ...(req.signal?.aborted ? { error: "other" as const } : {}) }) }, () => stop.signal);
    expect(await value("x")).toEqual({ ok: false, interrupted: true });
  });
});
