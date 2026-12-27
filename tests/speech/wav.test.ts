import { describe, expect, it } from "vitest";
import { checkSpeechWav, MAX_SPEECH_SECONDS } from "../../src/speech/wav.ts";

/** A WAV file: 16-bit samples of silence, with the header fields given. */
function wav(over: { seconds?: number; rate?: number; channels?: number; bits?: number; format?: number; tag?: string } = {}): Buffer {
  const rate = over.rate ?? 16000;
  const channels = over.channels ?? 1;
  const bits = over.bits ?? 16;
  const data = Buffer.alloc(Math.round((over.seconds ?? 1) * rate) * channels * (bits / 8));
  const head = Buffer.alloc(44);
  head.write(over.tag ?? "RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(over.format ?? 1, 20);
  head.writeUInt16LE(channels, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE((rate * channels * bits) / 8, 28);
  head.writeUInt16LE((channels * bits) / 8, 32);
  head.writeUInt16LE(bits, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

describe("checking a recording before it goes to the speech engine", () => {
  it("accepts 16 kHz mono 16-bit speech and says how long it is", () => {
    expect(checkSpeechWav(wav({ seconds: 2.5 }))).toEqual({ ok: true, seconds: 2.5 });
  });

  it("accepts a file with extra chunks before the sound, as some recorders write", () => {
    const plain = wav({ seconds: 1 });
    const extra = Buffer.alloc(8 + 6);
    extra.write("LIST", 0);
    extra.writeUInt32LE(5, 4); // odd size: padded to even
    const withExtra = Buffer.concat([plain.subarray(0, 36), extra, plain.subarray(36)]);
    withExtra.writeUInt32LE(withExtra.length - 8, 4);
    expect(checkSpeechWav(withExtra)).toEqual({ ok: true, seconds: 1 });
  });

  it("refuses anything that is not that format", () => {
    for (const bad of [wav({ rate: 44100 }), wav({ channels: 2 }), wav({ bits: 8 }), wav({ format: 3 }), wav({ tag: "RIFX" })]) {
      expect(checkSpeechWav(bad)).toEqual({ ok: false, problem: "format" });
    }
    expect(checkSpeechWav(Buffer.from("hello"))).toEqual({ ok: false, problem: "format" });
    expect(checkSpeechWav(Buffer.alloc(0))).toEqual({ ok: false, problem: "format" });
  });

  it("refuses a recording that is longer than the limit, or shorter than a blink", () => {
    expect(checkSpeechWav(wav({ seconds: MAX_SPEECH_SECONDS + 1 }))).toEqual({ ok: false, problem: "too long" });
    expect(checkSpeechWav(wav({ seconds: 0.1 }))).toEqual({ ok: false, problem: "too short" });
  });

  it("refuses a header that claims more audio than the file holds", () => {
    const lie = wav({ seconds: 1 });
    lie.writeUInt32LE(10_000_000, 40);
    expect(checkSpeechWav(lie)).toEqual({ ok: false, problem: "format" });
  });
});
