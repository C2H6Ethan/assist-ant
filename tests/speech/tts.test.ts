import { describe, expect, it } from "vitest";
import { createHttpTextToSpeech } from "../../src/speech/tts.ts";

const RIFF = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45]);

const engine = (reply: () => Response | Promise<Response>, seen: { url?: string; body?: string; method?: string } = {}) =>
  createHttpTextToSpeech({
    url: "http://tts:5000",
    timeoutMs: 1000,
    fetch: (async (url: string, init: RequestInit) => {
      seen.url = url;
      seen.body = String(init.body);
      seen.method = String(init.method);
      return reply();
    }) as unknown as typeof fetch,
  });

describe("text to speech over HTTP", () => {
  it("sends the words as JSON to the voice container and returns the sound it makes", async () => {
    const seen: { url?: string; body?: string; method?: string } = {};
    const result = await engine(() => new Response(RIFF, { status: 200 }), seen).speak("Black Sails is removed.");
    expect(result).toEqual({ ok: true, wav: RIFF });
    expect(seen).toEqual({ url: "http://tts:5000/synthesize", method: "POST", body: JSON.stringify({ text: "Black Sails is removed." }) });
  });

  it("says unavailable when the container is down, answers with an error, or sends something that is not a WAV file", async () => {
    expect(await engine(() => Promise.reject(new Error("down"))).speak("hi")).toEqual({ ok: false });
    expect(await engine(() => new Response("oops", { status: 500 })).speak("hi")).toEqual({ ok: false });
    expect(await engine(() => new Response("<html>", { status: 200 })).speak("hi")).toEqual({ ok: false });
  });

  it("refuses an answer that is far too big to be a few sentences of speech", async () => {
    const big = new Uint8Array(8_000_001);
    big.set(RIFF);
    expect(await engine(() => new Response(big, { status: 200 })).speak("hi")).toEqual({ ok: false });
  });
});
