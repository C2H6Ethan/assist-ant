import type { AgentRunner } from "./agent-runner.ts";
import type { Inbound, Outbound } from "./channel.ts";
import { looksLikeSecret } from "./secret-guard.ts";

export interface CoreDeps {
  runner: AgentRunner;
  send(msg: Outbound): Promise<void>;
  /** Called when the conversation is reset, so per-conversation state (such as taint) is cleared too. */
  onNewConversation?: () => void;
}

export interface Core {
  /** Handle one message from the owner. Resolves when it has been fully dealt with. */
  handle(msg: Inbound): Promise<void>;
}

const MAX_WAITING = 3;

/** The core loop (design.md, Core): commands, secret guard, then a queue of one running request. */
export function createCore(deps: CoreDeps): Core {
  let sessionId: string | undefined;
  let running: AbortController | undefined;
  let pending = 0; // the running request plus those waiting
  let tail: Promise<void> = Promise.resolve();
  // Bumped by /new and /stop. A request that started before a bump must not touch the conversation afterwards.
  let conversation = 0;
  let stopEpoch = 0;

  const reply = (text: string) => deps.send({ kind: "reply", text });

  const runOne = async (text: string, myStopEpoch: number): Promise<void> => {
    if (myStopEpoch !== stopEpoch) return; // /stop was sent while this one waited
    const controller = new AbortController();
    const myConversation = conversation;
    running = controller;
    try {
      const result = await deps.runner.run({
        profile: "home",
        prompt: text,
        ...(sessionId ? { sessionId } : {}),
        signal: controller.signal,
      });
      if (controller.signal.aborted || myConversation !== conversation) return;
      if (result.error || result.text.trim() === "") {
        await reply("Something went wrong while answering. Please try again.");
        return;
      }
      sessionId = result.sessionId;
      await reply(result.text);
    } catch {
      if (!controller.signal.aborted && myConversation === conversation) await reply("Something went wrong while answering. Please try again.");
    } finally {
      running = undefined;
    }
  };

  return {
    async handle(msg) {
      const text = msg.text.trim();
      if (text === "/stop") {
        stopEpoch += 1;
        if (running) {
          running.abort();
          await reply("Stopped.");
        } else {
          await reply("Nothing is running.");
        }
        return;
      }
      if (text === "/new") {
        conversation += 1;
        stopEpoch += 1;
        running?.abort();
        sessionId = undefined;
        deps.onNewConversation?.();
        await reply("Started a new conversation.");
        return;
      }
      if (looksLikeSecret(text)) {
        await reply("That looks like a password or key. I did not read it. Add secrets on the panel instead.");
        return;
      }
      if (pending >= 1 + MAX_WAITING) {
        await reply("I am busy with other requests. Please try again in a moment.");
        return;
      }
      pending += 1;
      const epoch = stopEpoch;
      const mine = tail.then(() => runOne(text, epoch)).finally(() => {
        pending -= 1;
      });
      tail = mine.catch(() => {});
      await mine;
    },
  };
}
