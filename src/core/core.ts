import type { Confirmation } from "../confirm/confirmation.ts";
import type { AgentRunner } from "./agent-runner.ts";
import type { Inbound, Outbound } from "./channel.ts";
import { looksLikeSecret } from "./secret-guard.ts";

export interface CoreDeps {
  runner: AgentRunner;
  send(msg: Outbound): Promise<void>;
  confirmation: Confirmation;
  /** Called with every message before it is handled, so tools know the channel and room. */
  now?: () => number;
  onMessage?: (msg: Inbound) => void;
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
  let readbackFor: string | undefined; // the action whose readback was already sent

  /** If the agent left an action waiting, say what it is, once. */
  const sendReadbackIfNew = async (channel: Inbound["channel"]): Promise<boolean> => {
    const action = deps.confirmation.current();
    if (!action || action.id === readbackFor) return false;
    readbackFor = action.id;
    await deps.send({ kind: "readback", text: deps.confirmation.readback(channel === "telegram" ? "telegram" : "voice", action.room) });
    return true;
  };

  const runOne = async (text: string, myStopEpoch: number, channel: Inbound["channel"]): Promise<void> => {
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
      if (controller.signal.aborted || myConversation !== conversation) {
        deps.confirmation.cancel("stale request"); // a proposal from a request that was stopped or replaced
        return;
      }
      if (result.error || result.text.trim() === "") {
        // A proposal made before the failure still gets its readback, or it would wait unseen.
        if (!(await sendReadbackIfNew(channel))) await reply("Something went wrong while answering. Please try again.");
        return;
      }
      sessionId = result.sessionId;
      // When the agent proposed something, the readback replaces its own closing text (design: one voice).
      if (!(await sendReadbackIfNew(channel))) await reply(result.text);
    } catch {
      if (!controller.signal.aborted && myConversation === conversation) await reply("Something went wrong while answering. Please try again.");
    } finally {
      running = undefined;
    }
  };

  return {
    async handle(msg) {
      deps.onMessage?.(msg);
      const text = msg.text.trim();
      // A waiting action comes first: the owner's reply may be the confirmation (ADR 0003).
      if (deps.confirmation.current()) {
        const outcome = await deps.confirmation.respond({
          channel: msg.channel === "telegram" ? "telegram" : "voice",
          text,
          at: (deps.now ?? Date.now)(),
          ...(msg.room ? { room: msg.room } : {}),
          ...(msg.readbackEndedAt !== undefined ? { readbackEndedAt: msg.readbackEndedAt } : {}),
        });
        if (outcome.handled) {
          if (outcome.reply) await reply(outcome.reply);
          return;
        }
      }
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
        deps.confirmation.cancel("new conversation");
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
      const mine = tail.then(() => runOne(text, epoch, msg.channel)).finally(() => {
        pending -= 1;
      });
      tail = mine.catch(() => {});
      await mine;
    },
  };
}
