import { PHRASES } from "../../confirm/phrases.ts";
import { checkSpeechWav, MAX_SPEECH_SECONDS } from "../../speech/wav.ts";
import type { SpeechToText } from "../../speech/stt.ts";
import type { TextToSpeech } from "../../speech/tts.ts";
import { json, page, plain, readBytes, redirect } from "../http.ts";
import { talkPage } from "../pages/talk.ts";
import { MAX_TALK_CHARS, type SpeechTiming, type Talk } from "../talk.ts";
import type { Handler, Routes } from "./context.ts";

/** A little more than the limit, so a recording just over it gets the plain "too long" answer; far bigger is refused unread. */
const MAX_RECORDING_BYTES = (MAX_SPEECH_SECONDS + 5) * 32_000 + 1024;
/** The words of ADR 0013 that a confirmation by voice needs, so the engine expects them. */
const CONFIRMATION_HINT = ["yes", "cancel", ...Object.values(PHRASES)].join(", ");

/** One answer is cut to about 450 characters before it gets here (say.ts); this is the most the voice will take. */
const MAX_SAY_CHARS = 1000;
const MAX_SAY_BYTES = MAX_SAY_CHARS * 4;
const MAX_SAYING_AT_ONCE = 2;

const MESSAGES = {
  "nothing heard": "Nothing heard. Hold the button the whole time you speak, and talk close to the microphone.",
  unavailable: "The speech engine is not running, so the microphone cannot be used right now. You can still type.",
  format: "That recording could not be read. Reload the page and try again.",
  "too long": `That was too long. Keep each recording under ${MAX_SPEECH_SECONDS} seconds.`,
  "not understood": "That could not be sent as speech. Type it instead.",
  busy: "Still working on the last recording. Try again in a moment.",
} as const;
const problem = (status: number, kind: keyof typeof MESSAGES | "too short") => json(status, { ok: false, problem: kind, message: MESSAGES[kind === "too short" ? "nothing heard" : kind] });

/**
 * The page measures how long it was quiet between the end of the last spoken answer and the start of the recording, with its own clock,
 * so the gap is exact even though the start itself is only estimated from when the recording arrived.
 */
function timing(speechStartedAt: number, quietBeforeMs: string | string[] | undefined): SpeechTiming {
  const quiet = Number(Array.isArray(quietBeforeMs) ? quietBeforeMs[0] : quietBeforeMs);
  return Number.isFinite(quiet) && quiet >= 0 && quiet < 3_600_000 ? { speechStartedAt, confirmationEndedAt: speechStartedAt - quiet } : { speechStartedAt };
}

/** Typing and speaking to the assistant. What is said is never written to the Dashboard's audit lines; the assistant logs its own actions. */
export function talkRoutes(talk: Talk, speech: SpeechToText | undefined, tts: TextToSpeech | undefined, hostPort: string, confirmingByVoice: () => boolean, now: () => number): Routes {
  let listening = false; // the speech engine does one recording at a time
  const voiceOptions = () => (speech ? { serverVoice: tts !== undefined, port: hostPort } : undefined);
  const show: Handler = (ctx) => page(200, talkPage(talk.messages(), talk.busy(), ctx.chrome!, undefined, voiceOptions()));
  const send: Handler = (ctx) => {
    const text = (ctx.form["text"] ?? "").trim();
    if (talk.say(text) || text === "") return redirect("/talk");
    return page(400, talkPage(talk.messages(), talk.busy(), ctx.chrome!, { typed: text, text: `That is too long. Keep it under ${MAX_TALK_CHARS} characters.` }, voiceOptions()));
  };
  const stop: Handler = () => {
    talk.say("/stop");
    return redirect("/talk");
  };
  const fresh: Handler = () => {
    talk.say("/new");
    return redirect("/talk");
  };
  const voice: Handler = async (ctx) => {
    if (!/^audio\/wav\b/i.test(ctx.req.headers["content-type"] ?? "")) return plain(415, "That is not a recording.");
    const body = await readBytes(ctx.req, MAX_RECORDING_BYTES);
    if (!body.ok) return plain(413, "That recording is too big.");
    const arrivedAt = now();
    const checked = checkSpeechWav(body.body);
    if (!checked.ok) return problem(400, checked.problem);
    if (!speech) return problem(503, "unavailable");
    if (listening) return problem(429, "busy");
    listening = true;
    try {
      const heard = await speech.transcribe(body.body, confirmingByVoice() ? { hint: CONFIRMATION_HINT } : {});
      if (!heard.ok) return heard.problem === "unavailable" ? problem(503, "unavailable") : problem(200, "nothing heard");
      return talk.hear(heard.text, timing(arrivedAt - checked.seconds * 1000, ctx.req.headers["x-quiet-before-ms"])) ? json(200, { ok: true, text: heard.text }) : problem(200, "not understood");
    } finally {
      listening = false;
    }
  };
  // The words to say come from the page; what is said is what the page already shows, and it is never kept.
  let saying = 0; // the page fetches the next sentence while one plays, so two at once is normal; more is not
  const say: Handler = async (ctx) => {
    if (saying >= MAX_SAYING_AT_ONCE) return plain(429, "Still making the last sentences. Try again in a moment.");
    saying += 1;
    try {
      return await sayOne(ctx);
    } finally {
      saying -= 1;
    }
  };
  const sayOne: Handler = async (ctx) => {
    const body = await readBytes(ctx.req, MAX_SAY_BYTES);
    const text = body.ok ? body.body.toString("utf8").trim() : "";
    if (!body.ok || text === "" || text.length > MAX_SAY_CHARS) return plain(400, "There is nothing to say, or it is too long.");
    const spoken = tts ? await tts.speak(text) : { ok: false as const };
    return spoken.ok ? { status: 200, bytes: spoken.wav, type: "audio/wav" } : plain(503, "The voice is not running.");
  };
  return { "POST /talk/say": say, "POST /talk/voice": voice, "POST /talk/new": fresh, "GET /talk": show, "POST /talk": send, "POST /talk/stop": stop };
}
