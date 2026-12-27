import type { Inbound, NextStep, Outbound } from "../core/channel.ts";
import { looksLikeSecret } from "../secrets/guard.ts";
import { forSpeaking } from "./say.ts";

export interface TalkMessage {
  from: "you" | "assistant";
  text: string;
  /** Shown letter for letter: the owner approves what a confirmation says. */
  exact?: true;
  steps?: NextStep[];
  /** Set on answers to a spoken request, which the page reads aloud. A counter, so the page reads each one once and never an old one. */
  speak?: number;
  /** What is read aloud for it: shorter than the text, with no links or sources (say.ts). */
  say?: string;
}

/** What the page knows about the sound of a recording. Both are on the core's clock. */
export interface SpeechTiming {
  speechStartedAt: number;
  /** When the last answer finished playing on the page, if one was heard. */
  confirmationEndedAt?: number;
}

/** The typed conversation on the Dashboard. It is kept in memory only: a restart starts it empty. */
export interface Talk {
  /** False when there was nothing to send or it was too long. The answer arrives later, through `receive`. */
  say(text: string): boolean;
  /** Words from the microphone on this page. They count as spoken (anyone in the room could have said them), and are never a command like /new. */
  hear(text: string, timing?: SpeechTiming): boolean;
  /** Everything the assistant tells the owner: answers, confirmations and watch messages. */
  receive(message: Outbound): void;
  messages(): readonly TalkMessage[];
  /** True while an answer is still on its way. */
  busy(): boolean;
}

export const MAX_TALK_CHARS = 2000;
/** The room of the microphone on the Talk page (ADR 0016: a confirmation binds to the room it was asked in). */
export const TALK_PAGE_ROOM = "talk-page";
const MAX_KEPT = 100;

export function createTalk(deps: { handle: (msg: Inbound) => Promise<void>; isIdle: () => boolean; now: () => number }): Talk {
  const messages: TalkMessage[] = [];
  let outstanding = 0;
  // When the last confirmation was shown. The page reports when it finished playing (never earlier than this); if it reports nothing, shown counts as played.
  let confirmationShownAt: number | undefined;
  // The latest request decides: answers that follow a spoken one are read aloud (status notes never are), answers that follow a typed one are not.
  // Requests run one at a time, so this is only wrong for a late answer to an earlier request after the owner switched.
  let lastWasSpoken = false;
  let spokenCount = 0;
  const add = (message: TalkMessage): void => {
    messages.push(message);
    if (messages.length > MAX_KEPT) messages.shift();
  };
  const hand = (inbound: Inbound): void => {
    outstanding += 1;
    deps
      .handle(inbound)
      .catch(() => add({ from: "assistant", text: "Something went wrong while answering. Please try again." }))
      .finally(() => (outstanding -= 1));
  };
  const show = (text: string): void => add({ from: "you", text: looksLikeSecret(text) ? "(hidden: it looked like a password or key)" : text });
  return {
    say(input) {
      const text = input.trim();
      if (text === "" || text.length > MAX_TALK_CHARS) return false;
      // A new chat starts empty; its own command is not part of it.
      if (text === "/new") messages.length = 0;
      else show(text);
      lastWasSpoken = false;
      hand({ channel: "talk", text, receivedAt: deps.now() });
      return true;
    },
    hear(input, timing) {
      const spoken = input.trim();
      if (spoken === "" || spoken.length > MAX_TALK_CHARS || spoken.startsWith("/")) return false;
      // "New chat" is the one thing that is said as a command, because /new cannot be spoken and a read-from-outside chat needs it.
      const newChat = /^(start )?(a )?new (chat|conversation)[.!]?$/i.test(spoken);
      const text = newChat ? "/new" : spoken;
      if (newChat) messages.length = 0;
      else show(text);
      lastWasSpoken = true;
      // A playback end earlier than the moment the confirmation was shown cannot be true: the page cannot claim it.
      const ended = [timing?.confirmationEndedAt, confirmationShownAt].filter((t) => t !== undefined);
      hand({
        channel: newChat ? "talk" : "voice",
        ...(newChat ? {} : { room: TALK_PAGE_ROOM }),
        text,
        receivedAt: deps.now(),
        ...(timing ? { speechStartedAt: timing.speechStartedAt } : {}),
        ...(ended.length ? { confirmationEndedAt: Math.max(...ended) } : {}),
      });
      return true;
    },
    receive: (message) => {
      if (message.kind === "confirmationText") confirmationShownAt = deps.now();
      const aloud = lastWasSpoken && message.kind !== "status";
      add({ from: "assistant", text: message.text, ...(aloud ? { speak: (spokenCount += 1), say: forSpeaking(message.text) } : {}), ...(message.kind === "confirmationText" ? { exact: true as const } : {}), ...(message.steps ? { steps: message.steps } : {}) });
    },
    messages: () => messages,
    busy: () => outstanding > 0 || !deps.isIdle(),
  };
}
