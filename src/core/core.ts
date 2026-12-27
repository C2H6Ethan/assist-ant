import { cutAnswer, WEB_TIMEOUT_MS } from "../web/answer.ts";
import type { Confirmation } from "../confirm/confirmation.ts";
import { failureMessage } from "../agent/failure.ts";
import type { AgentResult, AgentRunner } from "./agent-runner.ts";
import { originOf, type Inbound, type NextStep, type Outbound } from "./channel.ts";
import { looksLikeSecret } from "../secrets/guard.ts";
import type { Lane, WebTask } from "../web/queue.ts";
import { createWebThread } from "../web/thread.ts";

export interface CoreDeps {
  runner: AgentRunner;
  send(msg: Outbound): Promise<void>;
  confirmation: Confirmation;
  now?: () => number;
  /** Called when a request starts running, with the message it answers, so tools know its words, channel and room. */
  onRequestStart?: (msg: Inbound) => void;
  /** Extra slash commands answered by code (such as /memory). The reply is sent as is; the agent never sees them. */
  commands?: Record<string, () => string>;
  /** Lines the code adds to the reply of the request that just ended (such as "Noted: ..."). */
  takeNotices?: () => string[];
  /** The pages the request that just ended leads to. */
  takeSteps?: () => NextStep[];
  /** The owner's time zone, for the times in messages. */
  timeZone?: string;
  /** The web task the home agent left for the core, if any. Taking it empties the queue. The core runs it after the reply. */
  takeWebTask?: (lane?: Lane) => WebTask | undefined;
  /** Sends a text to the owner's own channel. `outside` breaks up its addresses, so nothing fetches them for a preview. */
  sendToOwner?: (text: string, options: { via: string; outside: boolean }) => Promise<{ ok: true; name: string } | { ok: false; error: string }>;
  /** How long a web task may run. Default 5 minutes (design: timeouts). */
  webTimeoutMs?: number;
  /** Called when the conversation is reset, so per-conversation state (such as taint) is cleared too. */
  onNewConversation?: () => void;
}

export interface Core {
  /** Runs the web task an approved action left, if any. For approvals that do not come in as a message (the Dashboard). */
  runApproved(): void;
  /** The next request starts a new conversation. Running work is left alone. */
  startFreshNext(): void;
  /** Handle one message from the owner. Resolves when it has been fully dealt with. */
  handle(msg: Inbound): Promise<void>;
  /** True when no request is running or waiting. */
  isIdle(): boolean;
  /** Ends when the work being done now is stopped, for helpers that a tool starts. */
  signal(): AbortSignal | undefined;
}

const MAX_WAITING = 3;
const WEB_FAILED = "The web task did not work. Please try again.";
const WEB_LABEL = "From the web (a summary of pages, not from me):";
const WEB_NOT_STARTED = "The web task was not started because a change is waiting for your OK. Answer that first, then ask again.";
const WEB_WAITING_NOTE = "(A change is still waiting for your OK. A yes would approve that change, nothing in the text above.)";
const WEB_NOTHING_TO_SEND = "I no longer have that web answer, so nothing was sent. Ask me to look it up again.";
const WEB_TOO_SLOW = "The web task took too long and was stopped.";
/** Said ahead of spoken requests: a speech engine wrote the words down, and it sometimes picks a word that sounds like the right one. */
const SPOKEN_NOTE = "[From the program, not the owner: these words were spoken and written down by a speech engine. A word may be wrong and sound like the right one, for example a name or a number. If a name is not found, look at what really exists with the right connector (a list or a search), take the closest-sounding one and say which you took; if two are equally close, ask. A change must use the exact name from that lookup, never the heard word. If another reading of a number or a word makes more sense, use it and say which words you took. If the difference matters and you cannot tell, ask what was meant. Your answer will be read aloud by a speaker: say the main fact in two or three short sentences, in plain words, with no links, no lists and no names of sources. Do not say where or how to confirm a change: the program tells the owner.]";
/** Said ahead of a web search that was asked for by voice and is to be heard, not sent to a phone: the sources stay out of the speaker. */
const WEB_SPOKEN_NOTE = "[From the program: this answer will be read aloud by a speaker. Give the main fact in two or three short sentences, with no links, no list of sources and no lists or markup. Say in a few words what you could not check.]";
/** One search runs and one waits; a third is turned away. */
const MAX_WEB = 2;
const WEB_BUSY = "Two web searches are already running or waiting. Ask again when one has finished.";
const WEB_BUSY_APPROVED = "Two web searches are already running or waiting, so the one you approved was not started. Ask again when one has finished.";
/** After this long without a request the next one starts a new conversation (design.md, Sessions). */
const IDLE_RESET_MS = 30 * 60_000;

/** The core loop (design.md, Core): commands, secret guard, then a queue of one running request. */
export function createCore(deps: CoreDeps): Core {
  let sessionId: string | undefined;
  let lastRequestEnded: number | undefined;
  const webThread = createWebThread();
  /** The next request starts from nothing: no earlier messages, and the facts and skills are read again. */
  const forgetConversation = (): void => {
    sessionId = undefined;
    answeredChange = undefined;
    webThread.clear();
    deps.onNewConversation?.();
  };
  let freshNext = false; // something was removed from its notes: the old conversation may still repeat it
  let running: AbortController | undefined;
  let pending = 0; // the running request plus those waiting
  let tail: Promise<void> = Promise.resolve();
  // Bumped by /new and /stop. A request that started before a bump must not touch the conversation afterwards.
  let generation = 0;
  // Web searches run beside the chat, one at a time with one waiting, so a long search never holds up a message.
  // Only /stop ends them (stopped); /new leaves a running search to finish.
  let webRunning: AbortController | undefined;
  let webPending = 0;
  let webTail: Promise<void> = Promise.resolve();
  let stopped = 0;
  let requests = 0;
  let topics = 0; // counts new topics, which end the earlier web answers

  const reply = (text: string, steps: NextStep[] = []) => deps.send({ kind: "reply", text, ...(steps.length ? { steps } : {}) });
  let confirmationTextFor: string | undefined; // the action whose confirmationText was already sent
  /** How the owner's answer to a change ended. The agent never sees that answer, so without this it thinks the change still waits. */
  let answeredChange: string | undefined;

  /** If the agent left an action waiting, say what it is, once. */
  const sendConfirmationTextIfNew = async (channel: Inbound["channel"]): Promise<boolean> => {
    const action = deps.confirmation.current();
    if (!action || action.origin === "dashboard" || action.id === confirmationTextFor) return false; // a change started on the Dashboard is answered there
    confirmationTextFor = action.id;
    const steps = deps.takeSteps?.() ?? [];
    await deps.send({ kind: "confirmationText", text: deps.confirmation.confirmationText(originOf(channel), action.room), ...(steps.length ? { steps } : {}) });
    return true;
  };

  const withNotices = (text: string): string => {
    const notices = deps.takeNotices?.() ?? [];
    return notices.length ? `${text}\n\n${notices.join("\n")}` : text;
  };

  /** One piece of work for the owner: its own abort handle, tied to the conversation it started in. It does nothing if /stop or /new came first. */
  interface Scope {
    signal: AbortSignal;
    /** True once /stop or /new happened, or the work was aborted. The work must not touch the conversation then. */
    stale(): boolean;
  }
  const inScope = async (epoch: number, work: (scope: Scope) => Promise<void>): Promise<void> => {
    if (epoch !== generation) return;
    const controller = new AbortController();
    running = controller;
    const scope: Scope = { signal: controller.signal, stale: () => controller.signal.aborted || epoch !== generation };
    try {
      await work(scope);
    } finally {
      running = undefined;
    }
  };

  const explain = (result: AgentResult): string => failureMessage(result.error ?? "", { resetsAt: result.resetsAt, now: (deps.now ?? Date.now)(), timeZone: deps.timeZone ?? "UTC" });

  /** A new topic ends the old one as soon as it is taken, whether or not it then runs: "those" must not mean something older. */
  const takeTask = (lane: Lane): WebTask | undefined => {
    const task = deps.takeWebTask?.(lane);
    if (task && !task.followUp) {
      webThread.clear();
      topics += 1;
    }
    return task;
  };

  /**
   * A web answer the owner asked to get on their phone or chat app; returns what to tell them in the chat. Its links stay
   * whole, or it would be useless: the web agent knew nothing private to hide in one. A confirmed task did, so there they are broken.
   */
  const sendAnswer = async (answer: string, via: string, lane: Lane): Promise<string> => {
    const sent = await deps.sendToOwner?.(`From the web:\n${answer}`, { via, outside: lane === "confirmed" });
    if (!sent) return "Not sent: nothing is connected that can send a message.";
    return sent.ok ? `Sent with ${sent.name}.` : `Not sent: ${sent.error}.`;
  };

  /**
   * Runs a web task in its own fresh conversation. Only the instruction goes in, for a follow-up with the earlier answers;
   * the answer goes straight to the owner (design: web tasks).
   */
  /** What the chat was like when a web task was handed over, to tell later whether it moved on. */
  interface Asked {
    conversation: number;
    requests: number;
    topics: number;
    /** The request that started it was spoken. */
    spoken: boolean;
  }
  const runWebTask = async ({ instruction, followUp, sendVia }: WebTask, lane: Lane, scope: Scope, asked: Asked): Promise<void> => {
    // "Send me that" with no earlier answer kept would put a guess on the owner's phone.
    if (followUp && sendVia !== undefined && webThread.isEmpty()) return reply(WEB_NOTHING_TO_SEND);
    const timeout = AbortSignal.timeout(deps.webTimeoutMs ?? WEB_TIMEOUT_MS);
    let message: string;
    let answer: string | undefined;
    try {
      const result = await deps.runner.run({ profile: "web", prompt: `${asked.spoken && sendVia === undefined ? `${WEB_SPOKEN_NOTE}\n\n` : ""}${webThread.prompt(instruction, followUp)}`, signal: AbortSignal.any([scope.signal, timeout]) });
      if (timeout.aborted) message = WEB_TOO_SLOW;
      else if (result.error && result.error !== "other") message = explain(result);
      else if (result.error || result.text.trim() === "") message = WEB_FAILED;
      else {
        answer = cutAnswer(result.text);
        // The chat moved on while this ran: say which question it answers.
        // A confirmed task may hold personal details the owner approved for it alone, so its words are not repeated.
        const moved = requests !== asked.requests;
        message = `${WEB_LABEL}${moved ? (lane === "confirmed" ? " about the search you approved" : ` about "${instruction}"`) : ""}\n${answer}`;
      }
    } catch {
      message = timeout.aborted ? WEB_TOO_SLOW : WEB_FAILED;
    }
    if (scope.stale()) return;
    // A confirmed task carries personal details the owner approved for it alone. Its answer may repeat them, so nothing of it is kept.
    if (answer !== undefined && lane === "turn" && generation === asked.conversation && topics === asked.topics) webThread.add({ asked: instruction, answered: answer });
    if (answer !== undefined && sendVia !== undefined) message = `${message}\n\n${await sendAnswer(answer, sendVia, lane)}`;
    if (scope.stale()) return; // /stop came while it was being sent
    // A page can say "reply yes". A yes would approve the waiting change, so the owner is told that.
    await reply(deps.confirmation.current() ? `${message}\n\n${WEB_WAITING_NOTE}` : message);
  };

  /** Runs a web task beside the chat. It ends with /stop, with its time, or with its answer. */
  const startWeb = (task: WebTask, lane: Lane): void => {
    if (webPending >= MAX_WEB) {
      // The task was already taken from the queue, so an approved one is gone: the owner is told to ask again.
      void reply(lane === "confirmed" ? WEB_BUSY_APPROVED : WEB_BUSY);
      return;
    }
    const asked: Asked = { conversation: generation, requests, topics, spoken: lastWasSpoken };
    webPending += 1;
    const epoch = stopped;
    webTail = webTail
      .then(async () => {
        if (epoch !== stopped) return;
        const controller = new AbortController();
        webRunning = controller;
        const scope: Scope = { signal: controller.signal, stale: () => controller.signal.aborted || epoch !== stopped };
        try {
          await runWebTask(task, lane, scope, asked);
        } finally {
          webRunning = undefined;
        }
      })
      .catch(() => {})
      .finally(() => {
        webPending -= 1;
      });
  };

  const runOne = (msg: Inbound, text: string, epoch: number): Promise<void> =>
    inScope(epoch, async (scope) => {
      const channel = msg.channel;
      requests += 1;
      if (freshNext || (lastRequestEnded !== undefined && (deps.now ?? Date.now)() - lastRequestEnded >= IDLE_RESET_MS)) forgetConversation();
      freshNext = false;
      deps.takeSteps?.(); // none left over from a request that failed
      deps.onRequestStart?.({ ...msg, text });
      let answered = false;
      const spoken = msg.channel === "voice" ? `${SPOKEN_NOTE}\n\n${text}` : text;
      const prompt = answeredChange === undefined || sessionId === undefined ? spoken : `[From the program, not the owner: the change you proposed was answered and the owner was told: "${answeredChange}"]\n\n${spoken}`;
      answeredChange = undefined;
      try {
        const result = await deps.runner.run({ profile: "home", prompt, ...(sessionId ? { sessionId } : {}), signal: scope.signal });
        if (scope.stale()) {
          deps.confirmation.cancel("stale request"); // a proposal from a request that was stopped or replaced
        } else if (result.error || result.text.trim() === "") {
          // A proposal made before the failure still gets its confirmationText, or it would wait unseen.
          if (!(await sendConfirmationTextIfNew(channel))) await reply(explain(result));
        } else {
          sessionId = result.sessionId;
          // When the agent proposed something, the confirmationText replaces its own closing text (design: one voice).
          if (!(await sendConfirmationTextIfNew(channel))) await reply(withNotices(result.text), deps.takeSteps?.());
          answered = true;
        }
      } catch {
        if (!scope.stale()) await reply("Something went wrong while answering. Please try again.");
      }
      lastRequestEnded = (deps.now ?? Date.now)();
      // A web task this turn left runs only after a good answer. After a failure or a stop it is dropped, never kept for later.
      const task = takeTask("turn");
      if (answered && task) {
        // A change is waiting: its yes must not be answered by anything the web brings back.
        if (deps.confirmation.current()) await reply(WEB_NOT_STARTED);
        else if (!scope.stale()) startWeb(task, "turn"); // /stop may have come while the reply was sent
      }
    });

  /** A confirmed action can leave a web task (sharing a sensitive fact with it); it is run like any other. */
  let lastWasSpoken = false;
  const runApproved = (): void => {
    const task = takeTask("confirmed");
    if (!task) return;
    startWeb(task, "confirmed");
  };

  return {
    runApproved,
    isIdle: () => pending === 0 && webPending === 0,
    startFreshNext: () => void (freshNext = true),
    signal: () => running?.signal,
    async handle(msg) {
      const text = msg.text.trim();
      lastWasSpoken = msg.channel === "voice"; // a web answer follows how the owner is talking right now
      // A waiting action comes first: the owner's reply may be the confirmation (ADR 0003).
      const outcome = await deps.confirmation.respond({
        channel: originOf(msg.channel),
        text,
        at: (deps.now ?? Date.now)(),
        ...(msg.room ? { room: msg.room } : {}),
        ...(msg.confirmationEndedAt !== undefined ? { confirmationEndedAt: msg.confirmationEndedAt } : {}),
        ...(msg.speechStartedAt !== undefined ? { speechStartedAt: msg.speechStartedAt } : {}),
      });
      if (outcome.handled) {
        if (outcome.reply) {
          answeredChange = outcome.reply;
          await reply(outcome.reply);
        }
        runApproved();
        return;
      }
      if (text === "/stop") {
        generation += 1;
        stopped += 1;
        if (running || webRunning || webPending > 0) {
          running?.abort();
          webRunning?.abort();
          await reply("Stopped.");
        } else {
          await reply("Nothing is running.");
        }
        return;
      }
      const command = deps.commands?.[text];
      if (command) {
        await reply(command());
        return;
      }
      if (text === "/new") {
        generation += 1;
        running?.abort();
        deps.confirmation.cancel("new conversation");
        forgetConversation();
        await reply("Started a new conversation.");
        return;
      }
      if (looksLikeSecret(text)) {
        await reply("That looks like a password or key. I did not read it. Add secrets on the dashboard instead.");
        return;
      }
      if (pending >= 1 + MAX_WAITING) {
        await reply("I am busy with other requests. Please try again in a moment.");
        return;
      }
      pending += 1;
      const epoch = generation;
      const mine = tail.then(() => runOne(msg, text, epoch)).finally(() => {
        pending -= 1;
      });
      tail = mine.catch(() => {});
      await mine;
    },
  };
}
