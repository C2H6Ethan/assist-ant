import type { Inbound, NextStep, Outbound } from "../core/channel.ts";
import { looksLikeSecret } from "../secrets/guard.ts";

export interface TalkMessage {
  from: "you" | "assistant";
  text: string;
  /** Shown letter for letter: the owner approves what a confirmation says. */
  exact?: true;
  steps?: NextStep[];
}

/** The typed conversation on the Dashboard. It is kept in memory only: a restart starts it empty. */
export interface Talk {
  /** False when there was nothing to send or it was too long. The answer arrives later, through `receive`. */
  say(text: string): boolean;
  /** Everything the assistant tells the owner: answers, confirmations, watch and digest messages. */
  receive(message: Outbound): void;
  messages(): readonly TalkMessage[];
  /** True while an answer is still on its way. */
  busy(): boolean;
}

export const MAX_TALK_CHARS = 2000;
const MAX_KEPT = 100;

export function createTalk(deps: { handle: (msg: Inbound) => Promise<void>; isIdle: () => boolean; now: () => number }): Talk {
  const messages: TalkMessage[] = [];
  let outstanding = 0;
  const add = (message: TalkMessage): void => {
    messages.push(message);
    if (messages.length > MAX_KEPT) messages.shift();
  };
  return {
    say(input) {
      const text = input.trim();
      if (text === "" || text.length > MAX_TALK_CHARS) return false;
      // A new chat starts empty; its own command is not part of it.
      if (text === "/new") messages.length = 0;
      else add({ from: "you", text: looksLikeSecret(text) ? "(hidden: it looked like a password or key)" : text });
      outstanding += 1;
      deps
        .handle({ channel: "talk", text, receivedAt: deps.now() })
        .catch(() => add({ from: "assistant", text: "Something went wrong while answering. Please try again." }))
        .finally(() => (outstanding -= 1));
      return true;
    },
    receive: (message) => add({ from: "assistant", text: message.text, ...(message.kind === "confirmationText" ? { exact: true as const } : {}), ...(message.steps ? { steps: message.steps } : {}) }),
    messages: () => messages,
    busy: () => outstanding > 0 || !deps.isIdle(),
  };
}
