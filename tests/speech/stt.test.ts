import { describe, expect, it } from "vitest";
import { createHttpSpeechToText } from "../../src/speech/stt.ts";

const WAV = Buffer.from("RIFF-pretend-audio");

const rig = (reply: () => Response | Promise<Response>) => {
  const calls: { url: string; init: RequestInit }[] = [];
  const stt = createHttpSpeechToText({
    url: "http://speech:9000",
    timeoutMs: 50,
    fetch: async (url, init) => (calls.push({ url: String(url), init: init ?? {} }), reply()),
  });
  return { stt, calls };
};

describe("speech to text through the speech container", () => {
  it("sends the recording and returns the words, trimmed", async () => {
    const { stt, calls } = rig(() => Response.json({ text: "  delete it. " }));
    expect(await stt.transcribe(WAV)).toEqual({ ok: true, text: "delete it." });
    expect(calls[0]!.url).toBe("http://speech:9000/transcribe");
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>)["content-type"]).toBe("audio/wav");
  });

  it("passes the words it expects as a hint, and nothing when there is none", async () => {
    const withHint = rig(() => Response.json({ text: "yes" }));
    await withHint.stt.transcribe(WAV, { hint: "yes, cancel" });
    expect(withHint.calls[0]!.url).toBe("http://speech:9000/transcribe?hint=yes%2C%20cancel");
    const without = rig(() => Response.json({ text: "yes" }));
    await without.stt.transcribe(WAV);
    expect(without.calls[0]!.url).toBe("http://speech:9000/transcribe");
  });

  it("says nothing was heard when the text is empty", async () => {
    expect(await rig(() => Response.json({ text: "  " })).stt.transcribe(WAV)).toEqual({ ok: false, problem: "nothing heard" });
  });

  it("says the engine is not available when it cannot be reached, answers badly or is too slow", async () => {
    const down = createHttpSpeechToText({ url: "http://speech:9000", timeoutMs: 50, fetch: async () => Promise.reject(new Error("refused")) });
    expect(await down.transcribe(WAV)).toEqual({ ok: false, problem: "unavailable" });
    expect(await rig(() => new Response("oops", { status: 500 })).stt.transcribe(WAV)).toEqual({ ok: false, problem: "unavailable" });
    expect(await rig(() => Response.json({ nope: 1 })).stt.transcribe(WAV)).toEqual({ ok: false, problem: "unavailable" });
    const slow = createHttpSpeechToText({ url: "http://speech:9000", timeoutMs: 20, fetch: (_u, init) => new Promise((_r, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))) });
    expect(await slow.transcribe(WAV)).toEqual({ ok: false, problem: "unavailable" });
  });
});
