/**
 * The confirmation state machine (ADR 0003, 0013). A write becomes a pending action.
 * Only a reply from the owner, checked here, or the dashboard's approval can run it.
 * The model can only call `propose`.
 */

import { PHRASES, type PhraseKind } from "./phrases.ts";

export { PHRASES, type PhraseKind };

export type Tier = 1 | 2 | 3;
export type Origin = "telegram" | "voice";
/** Where a waiting action came from. Only the owner, on the Dashboard, can start one from there; the agent never can. */
export type ActionOrigin = Origin | "dashboard";

export interface ProposalInput {
  kind: string;
  params: Record<string, unknown>;
  /** What will happen, built by code from validated data. Written to complete "I will ...". */
  summary: string;
  /** The tier of this kind of write on its own (ADR 0013). */
  baseTier: Tier;
  phraseKind?: PhraseKind;
  /** A destructive parameter value, such as deleting files. */
  destructive?: boolean;
  /** A write from a generated connector. */
  generated?: boolean;
  /** The model's own words about the impact. Shown on its own line. */
  impactNote?: string;
  /** The session read outside text. */
  tainted: boolean;
  origin: ActionOrigin;
  room?: string;
}

export interface PendingAction {
  id: string;
  kind: string;
  params: Record<string, unknown>;
  summary: string;
  note?: string;
  tier: Tier;
  phrase?: string;
  origin: ActionOrigin;
  room?: string;
  createdAt: number;
  expiresAt: number;
}

export interface ExecResult {
  ok: boolean;
  /** Written by code. Never the raw error of a service. */
  message: string;
}
export interface Executor {
  run(action: PendingAction): Promise<ExecResult>;
}

export interface OwnerReply {
  channel: "telegram" | "voice";
  text: string;
  at: number;
  room?: string;
  /** Voice: when the confirmationText finished playing, including the measured output delay. */
  confirmationEndedAt?: number;
  /** Voice: when the owner began to speak, on the core's own clock. `at` is when the words arrived as text, which is later. */
  speechStartedAt?: number;
}

export type Outcome = { handled: false } | { handled: true; reply?: string; /** The action ran but did not work. */ failed?: true };

export type ProposeResult = { ok: true; action: PendingAction } | { ok: false; error: string };

export interface Confirmation {
  propose(input: ProposalInput): ProposeResult;
  current(): PendingAction | undefined;
  /** The waiting action, only when it may be answered on the Dashboard: tier 3 always, tier 2 in strict mode. */
  awaitingDashboard(): PendingAction | undefined;
  /** The text to send or speak for the current action. */
  confirmationText(channel: "telegram" | "voice", room?: string): string;
  /** The owner's next message while an action may be waiting. */
  respond(reply: OwnerReply): Promise<Outcome>;
  approveOnDashboard(id: string): Promise<Outcome>;
  denyOnDashboard(id: string): Promise<Outcome>;
  cancel(reason: string): void;
  setStrictMode(on: boolean): void;
}

/** How a waiting action ended without running. */
export type Settled = "cancelled" | "expired" | "denied";

export interface ConfirmationDeps {
  now(): number;
  newId(): string;
  executor: Executor;
  /** Called when a waiting action ends without running, so it can be written down. A failure here changes nothing. */
  onSettled?(action: PendingAction, how: Settled): void;
}

const TELEGRAM_WINDOW_MS = 2 * 60_000;
const VOICE_WINDOW_MS = { 1: 15_000, 2: 30_000 } as const;
// Deleting files takes longer to weigh, and the exact phrase is hard to say by accident.
const VOICE_DELETE_WINDOW_MS = 60_000;
const PANEL_WINDOW_MS = 10 * 60_000;
const TOO_LATE = "That request ran out of time, so nothing was changed. Ask me again if you still want it.";
const VOICE_QUIET_GAP_MS = 500;
const NOTE_LIMIT = 200;
// Voice replies are accepted a little after the window, to cover the confirmationText itself playing out.
const VOICE_GRACE_MS = 60_000;
// Without a measured end of the confirmationText, assume it takes this long from when it was handed out.
const ASSUMED_VOICE_READBACK_MS = 3_000;

// Only one trailing "." or "!" is ignored, so "yes?" and "yes!!!" are not a confirmation.
const normalise = (text: string): string => text.trim().toLowerCase().replace(/[.!]$/, "");
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const isNo = (text: string): boolean => ["no", "cancel", "stop", "never mind", "nevermind", "abort"].includes(normalise(text));
const isNearYes = (text: string): boolean => /^(y|yeah|yep|yup|ok|okay|sure|yes\b.*)$/.test(normalise(text));

/** Few letters apart: the number of single-letter changes to turn one text into the other. */
function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}
/** A short reply that sounds like the phrase: the speech engine most likely misheard it ("deleted", "dilute it"). */
const isNearPhrase = (text: string, phrase: string): boolean => {
  const heard = normalise(text);
  if (heard.split(/\s+/).length > 3) return false;
  return editDistance(heard, phrase) <= 4 || heard.split(/\s+/).some((word) => word.length >= 4 && phrase.split(" ").some((p) => p.slice(0, 4) === word.slice(0, 4)));
};

/** The tier an action needs: the manifest's own, raised by the code floors (destructive, generated, impact note, tainted, "yes" in the text). */
function tierFor(input: ProposalInput, hasNoteOrYes: boolean): Tier {
  if (input.baseTier === 3) return 3;
  const raised = input.destructive || input.generated || input.tainted || hasNoteOrYes;
  return Math.max(input.baseTier, raised ? 2 : 1) as Tier;
}

function windowFor(tier: Tier, origin: ActionOrigin, phrase?: string): number {
  if (tier === 3 || origin === "dashboard") return PANEL_WINDOW_MS;
  if (origin === "telegram") return TELEGRAM_WINDOW_MS;
  return phrase !== undefined && phrase === PHRASES.delete ? VOICE_DELETE_WINDOW_MS : VOICE_WINDOW_MS[tier];
}

export function createConfirmation(deps: ConfirmationDeps): Confirmation {
  let pending: PendingAction | undefined;
  let strict = false;
  // When the confirmationText was handed out. A confirmation counts only after the owner could have seen it.
  let shown: { id: string; at: number } | undefined;

  // The action that just ran out of time, so a late "yes" can be answered instead of reaching the agent.
  let expired: PendingAction | undefined;

  const clear = (): void => {
    pending = undefined;
  };
  /** The waiting action ends without running. */
  const settle = (how: Settled): void => {
    const action = pending;
    clear();
    if (!action) return;
    try {
      deps.onSettled?.(action, how);
    } catch {
      // A log that cannot be written must not change what happens to the action.
    }
  };
  const sweep = (): void => {
    if (pending && deps.now() > pending.expiresAt) {
      expired = pending;
      settle("expired");
    }
  };

  const dashboardOnly = (a: PendingAction): boolean => a.tier === 3 || (strict && a.tier === 2);

  const run = async (action: PendingAction): Promise<Outcome> => {
    clear(); // cleared before running, so a second confirmation cannot run it again
    try {
      const result = await deps.executor.run(action);
      return result.ok ? { handled: true, reply: result.message } : { handled: true, reply: "That did not work. Nothing was changed.", failed: true };
    } catch {
      return { handled: true, reply: "That did not work. It may be partly done; please check.", failed: true };
    }
  };

  /** A "yes" (or the phrase) that arrives after the action expired: tell the owner, change nothing. */
  const lateAnswer = (text: string): Outcome => {
    const late = expired;
    expired = undefined;
    const said = normalise(text);
    if (late && (said === "yes" || said === late.phrase)) {
      return { handled: true, reply: TOO_LATE };
    }
    return { handled: false };
  };

  return {
    propose(input) {
      sweep();
      if (pending) return { ok: false, error: "Another action is waiting for the owner. Do not ask again." };

      if (input.origin === "dashboard" && input.baseTier !== 3) return { ok: false, error: "A change started on the Dashboard must be a Dashboard-only one." };

      const note = oneLine(input.impactNote ?? "") ? oneLine(input.impactNote ?? "").slice(0, NOTE_LIMIT) : undefined;
      // "yes" in the confirmationText would let a stray yes confirm: such an action needs a phrase instead.
      const saysYes = /\byes\b/i.test(input.summary);
      const tier = tierFor(input, Boolean(note) || saysYes);

      const phrase = tier === 2 ? PHRASES[input.phraseKind ?? "generic"] : undefined;
      // No confirmationText may contain a confirm phrase other than its own (ADR 0013).
      const text = `${input.summary} ${note ?? ""}`.toLowerCase();
      const foreign = Object.values(PHRASES).find((p) => p !== phrase && text.includes(p));
      if (foreign) return { ok: false, error: `The action text contains the confirm phrase "${foreign}".` };

      const createdAt = deps.now();
      const window = windowFor(tier, input.origin, phrase);
      const action: PendingAction = {
        id: deps.newId(),
        kind: input.kind,
        params: input.params,
        summary: input.summary,
        ...(note ? { note } : {}),
        tier,
        ...(phrase ? { phrase } : {}),
        origin: input.origin,
        ...(input.room ? { room: input.room } : {}),
        createdAt,
        // Dashboard approval has its own, longer window; voice windows are also checked against the confirmationText end.
        expiresAt: createdAt + (strict && tier === 2 ? PANEL_WINDOW_MS : window + (input.origin === "voice" ? VOICE_GRACE_MS : 0)),
      };
      pending = action;
      return { ok: true, action };
    },

    current() {
      sweep();
      return pending;
    },

    awaitingDashboard() {
      sweep();
      return pending && dashboardOnly(pending) ? pending : undefined;
    },

    confirmationText(channel) {
      sweep();
      if (!pending) return "";
      if (shown?.id !== pending.id) shown = { id: pending.id, at: deps.now() };
      const lines = [`I will ${pending.summary}.`];
      if (pending.note) lines.push(`Heads-up: ${pending.note}`);
      if (dashboardOnly(pending)) lines.push("Approve it on the dashboard.");
      else if (channel === "telegram") lines.push("Reply yes within 2 minutes.");
      else if (pending.tier === 2 && pending.phrase) lines.push(`Say '${pending.phrase}' to confirm.`);
      else lines.push("Shall I?");
      return lines.join("\n");
    },

    async respond(reply) {
      sweep();
      const action = pending;
      if (!action) return lateAnswer(reply.text);
      expired = undefined;
      const text = normalise(reply.text);
      // Nothing counts before the confirmationText went out: a "yes" meant for something else must not confirm this.
      if (shown?.id !== action.id) return { handled: false };

      if (isNo(reply.text)) {
        settle("cancelled");
        return { handled: true, reply: "Cancelled." };
      }
      if (dashboardOnly(action)) {
        return text === "yes" || (action.phrase !== undefined && text === action.phrase)
          ? { handled: true, reply: "Open the dashboard to approve this." }
          : { handled: false };
      }

      if (reply.channel === "telegram") {
        if (action.origin !== "telegram") return { handled: false };
        if (reply.at > action.expiresAt) {
          settle("expired");
          return { handled: false };
        }
        if (text === "yes") return run(action);
      } else {
        // Voice: same room, after the confirmationText and a quiet gap, inside the window.
        if (action.origin !== "voice" || reply.room !== action.room) return { handled: true };
                // An end time from before this confirmationText was handed out belongs to an older confirmationText.
        const ended = reply.confirmationEndedAt !== undefined && reply.confirmationEndedAt >= shown.at ? reply.confirmationEndedAt : shown.at + ASSUMED_VOICE_READBACK_MS;
        // The time that counts is when the words were spoken: a transcript that arrives after playback may hold sound from during it.
        const spoke = reply.speechStartedAt ?? reply.at;
        if (spoke < ended + VOICE_QUIET_GAP_MS) return { handled: true }; // the speaker hearing itself, or too early
        const window = windowFor(action.tier, "voice", action.phrase);
        if (spoke - ended > window) {
          settle("expired");
          // The words were the answer, only too late: say so, instead of passing "delete it" on as a new request.
          const answered = action.tier === 1 ? text === "yes" : text === action.phrase;
          return answered ? { handled: true, reply: TOO_LATE } : { handled: false };
        }
        const confirmed = action.tier === 1 ? text === "yes" : text === action.phrase;
        if (confirmed) return run(action);
      }

      // Misheard phrase: nothing runs and the action keeps waiting, so the owner can simply say it again.
      if (action.tier === 2 && reply.channel === "voice" && action.phrase !== undefined && isNearPhrase(reply.text, action.phrase)) {
        return { handled: true, reply: `I did not catch that. Say '${action.phrase}' to confirm, or say no.` };
      }

      // Anything else cancels. A near-yes gets a short hint so it does not reach the model as a new request.
      settle("cancelled");
      if (isNearYes(reply.text)) {
        return {
          handled: true,
          reply:
            action.tier === 2 && reply.channel === "voice"
              ? `Cancelled. For this I need you to say '${action.phrase}'.`
              : "Cancelled. Reply exactly yes to confirm.",
        };
      }
      return { handled: false };
    },

    async approveOnDashboard(id) {
      sweep();
      // The tier table decides where an action may be answered: tier 1 and 2 by voice or chat (the Dashboard only in strict mode), tier 3 on the Dashboard.
      if (!pending || pending.id !== id || !dashboardOnly(pending)) return { handled: false };
      return run(pending);
    },

    async denyOnDashboard(id) {
      sweep();
      if (pending?.id !== id) return { handled: false };
      settle("denied");
      return { handled: true, reply: "Cancelled." };
    },

    cancel() {
      settle("cancelled");
    },

    setStrictMode(on) {
      strict = on;
    },
  };
}
