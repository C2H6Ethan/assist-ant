import { describe, expect, it } from "vitest";
import { createManifestWriter } from "../../src/agent/manifest-writer.ts";

const writer = (text: string, error?: string) => {
  const prompts: string[] = [];
  const write = createManifestWriter({ run: async (req) => (prompts.push(req.prompt), { text, sessionId: "s", ...(error ? { error } : {}) }) });
  return { write, prompts };
};

describe("writing a connector from documentation", () => {
  it("takes the JSON object out of the answer and ignores the words around it", async () => {
    const { write } = writer('I read the docs.\n```json\n{"id":"sbb","reads":[{"a":"}"}]}\n```\nDone.');
    expect(await write({ service: "SBB timetables", need: "next trains" })).toEqual({ id: "sbb", reads: [{ a: "}" }] });
  });

  it("tells the helper what is wanted, and for a repair what is there and what failed", async () => {
    const { write, prompts } = writer("{}");
    await write({ service: "SBB", need: "next trains", current: { id: "sbb" }, problem: "status 404 on /v9" });
    for (const part of ["SBB", "next trains", '"id":"sbb"', "status 404 on /v9"]) expect(prompts[0]).toContain(part);
  });

  it("gives nothing when the helper fails or answers without a manifest", async () => {
    expect(await writer("{}", "rate_limited").write({ service: "x", need: "y" })).toBeUndefined();
    expect(await writer("I could not find it.").write({ service: "x", need: "y" })).toBeUndefined();
  });
});

describe("Stop", () => {
  it("also stops the helper that reads the documentation", async () => {
    const stop = new AbortController();
    let seen: AbortSignal | undefined;
    const write = createManifestWriter({ run: async (req) => ((seen = req.signal), { text: "{}", sessionId: "s" }) }, () => stop.signal);
    await write({ service: "x", need: "y" });
    expect(seen!.aborted).toBe(false);
    stop.abort();
    expect(seen!.aborted).toBe(true);
  });
});
