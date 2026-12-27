/** The only audio the speech engine is given: 16 kHz, mono, 16-bit WAV (the Talk page makes it in the browser). */
export const MAX_SPEECH_SECONDS = 30;
const MIN_SPEECH_SECONDS = 0.2;
const RATE = 16000;

export type WavCheck = { ok: true; seconds: number } | { ok: false; problem: "format" | "too long" | "too short" };

/** Looks at the chunks only; the engine decides what is in the sound. A claimed length that the file does not hold is a format problem. */
export function checkSpeechWav(bytes: Uint8Array): WavCheck {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (b.length < 12 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WAVE") return { ok: false, problem: "format" };
  let plain = false;
  for (let at = 12; at + 8 <= b.length; ) {
    const name = b.toString("latin1", at, at + 4);
    const size = b.readUInt32LE(at + 4);
    const body = at + 8;
    if (name === "fmt ") {
      plain = size >= 16 && body + 16 <= b.length && b.readUInt16LE(body) === 1 && b.readUInt16LE(body + 2) === 1 && b.readUInt32LE(body + 4) === RATE && b.readUInt16LE(body + 14) === 16;
    } else if (name === "data") {
      if (!plain || body + size !== b.length) return { ok: false, problem: "format" };
      const seconds = size / 2 / RATE;
      if (seconds > MAX_SPEECH_SECONDS) return { ok: false, problem: "too long" };
      if (seconds < MIN_SPEECH_SECONDS) return { ok: false, problem: "too short" };
      return { ok: true, seconds };
    }
    at = body + size + (size % 2); // chunks are padded to an even size
  }
  return { ok: false, problem: "format" };
}
