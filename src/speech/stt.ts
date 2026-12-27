/** Turns a recording into words. The Talk page and later the room speaker use this seam; the engine behind it can change. */
export type Transcription = { ok: true; text: string } | { ok: false; problem: "nothing heard" | "unavailable" };

export interface SpeechToText {
  /** `wav` is 16 kHz mono 16-bit (see wav.ts). `hint` is words the engine should expect, for example the confirmation phrases. */
  transcribe(wav: Uint8Array, options?: { hint?: string }): Promise<Transcription>;
}

export interface HttpSpeechDeps {
  /** The speech container, for example http://speech:9000. */
  url: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}

export function createHttpSpeechToText(deps: HttpSpeechDeps): SpeechToText {
  const doFetch = deps.fetch ?? fetch;
  return {
    async transcribe(wav, options) {
      const hint = options?.hint ? `?hint=${encodeURIComponent(options.hint)}` : "";
      try {
        const reply = await doFetch(`${deps.url}/transcribe${hint}`, {
          method: "POST",
          headers: { "content-type": "audio/wav" },
          body: Buffer.from(wav),
          signal: AbortSignal.timeout(deps.timeoutMs),
        });
        if (!reply.ok) return { ok: false, problem: "unavailable" };
        const body: unknown = await reply.json();
        const text = typeof body === "object" && body !== null && "text" in body && typeof body.text === "string" ? body.text.trim() : undefined;
        if (text === undefined) return { ok: false, problem: "unavailable" };
        return text === "" ? { ok: false, problem: "nothing heard" } : { ok: true, text };
      } catch {
        return { ok: false, problem: "unavailable" };
      }
    },
  };
}
