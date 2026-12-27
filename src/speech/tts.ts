/** Turns words into sound. The Talk page and later the room speaker use this seam; the voice behind it can change. */
export type Speech = { ok: true; wav: Uint8Array } | { ok: false };

export interface TextToSpeech {
  speak(text: string): Promise<Speech>;
}

export interface HttpVoiceDeps {
  /** The voice container, for example http://tts:5000. */
  url: string;
  timeoutMs: number;
  fetch?: typeof fetch;
}

/** A few sentences of speech are well under this; more means something is wrong. */
const MAX_WAV_BYTES = 8_000_000;
const isWav = (bytes: Uint8Array): boolean => bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" && String.fromCharCode(...bytes.subarray(8, 12)) === "WAVE";

export function createHttpTextToSpeech(deps: HttpVoiceDeps): TextToSpeech {
  const doFetch = deps.fetch ?? fetch;
  return {
    async speak(text) {
      try {
        const reply = await doFetch(`${deps.url}/synthesize`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ text }),
          signal: AbortSignal.timeout(deps.timeoutMs),
        });
        if (!reply.ok) return { ok: false };
        const wav = new Uint8Array(await reply.arrayBuffer());
        return wav.length <= MAX_WAV_BYTES && isWav(wav) ? { ok: true, wav } : { ok: false };
      } catch {
        return { ok: false };
      }
    },
  };
}
