/**
 * The confirmation state machine (ADR 0003, 0013). A write becomes a pending action.
 * Only a reply from the owner, checked here, or the panel's approval can run it.
 * The model can only call `propose`.
 */

import { PHRASES, type PhraseKind } from "./phrases.ts";

export { PHRASES, type PhraseKind };

export type Tier = 1 | 2 | 3;
export type Origin = "telegram" | "voice";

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
  /** A write from a generated pack. */
  generated?: boolean;
  /** The model's own words about the impact. Shown on its own line. */
  impactNote?: string;
  /** The session read outside text. */
  tainted: boolean;
  origin: Origin;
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
  origin: Origin;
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
  /** Voice: when the readback finished playing, including the measured output delay. */
  readbackEndedAt?: number;
}

export type Outcome = { handled: false } | { handled: true; reply?: string };

export type ProposeResult = { ok: true; action: PendingAction } | { ok: false; error: string };

export interface Confirmation {
  propose(input: ProposalInput): ProposeResult;
  current(): PendingAction | undefined;
  /** The text to send or speak for the current action. */
  readback(channel: "telegram" | "voice", room?: string): string;
  /** The owner's next message while an action may be waiting. */
  respond(reply: OwnerReply): Promise<Outcome>;
  approveOnPanel(id: string): Promise<Outcome>;
  denyOnPanel(id: string): Promise<Outcome>;
  cancel(reason: string): void;
  setStrictMode(on: boolean): void;
}

export interface ConfirmationDeps {
  now(): number;
  newId(): string;
  executor: Executor;
}

const TELEGRAM_WINDOW_MS = 2 * 60_000;
const VOICE_WINDOW_MS = { 1: 15_000, 2: 30_000 } as const;
const PANEL_WINDOW_MS = 10 * 60_000;
const VOICE_QUIET_GAP_MS = 500;
const NOTE_LIMIT = 200;

// Only one trailing "." or "!" is ignored, so "yes?" and "yes!!!" are not a confirmation.
const normalise = (text: string): string => text.trim().toLowerCase().replace(/[.!]$/, "");
const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
const isNo = (text: string): boolean => ["no", "cancel", "stop", "never mind", "nevermind", "abort"].includes(normalise(text));
const isNearYes = (text: string): boolean => /^(y|yeah|yep|yup|ok|okay|sure|yes\b.*)$/.test(normalise(text));

export function createConfirmation(deps: ConfirmationDeps): Confirmation {
  let pending: PendingAction | undefined;
  let strict = false;
  // When the readback was handed out. A confirmation counts only after the owner could have seen it.
  let shown: { id: string; at: number } | undefined;

  const sweep = (): void => {
    if (pending && deps.now() > pending.expiresAt) pending = undefined;
  };

  const panelOnly = (a: PendingAction): boolean => a.tier === 3 || (strict && a.tier === 2);

  const run = async (action: PendingAction): Promise<Outcome> => {
    pending = undefined; // cleared before running, so a second confirmation cannot run it again
    try {
      const result = await deps.executor.run(action);
      return { handled: true, reply: result.ok ? result.message : "That did not work. Nothing was changed." };
    } catch {
      return { handled: true, reply: "That did not work. It may be partly done; please check." };
    }
  };

  return {
    propose(input) {
      sweep();
      if (pending) return { ok: false, error: "Another action is waiting for the owner. Do not ask again." };

      const note = oneLine(input.impactNote ?? "") ? oneLine(input.impactNote ?? "").slice(0, NOTE_LIMIT) : undefined;
      // "yes" in the readback would let a stray yes confirm: such an action needs a phrase instead.
      const saysYes = /\byes\b/i.test(input.summary);
      let tier = Math.max(input.baseTier, input.destructive || input.generated || note || input.tainted || saysYes ? 2 : 1) as Tier;
      if (input.baseTier === 3) tier = 3;

      const phrase = tier === 2 ? PHRASES[input.phraseKind ?? "generic"] : undefined;
      // No readback may contain a confirm phrase other than its own (ADR 0013).
      const text = `${input.summary} ${note ?? ""}`.toLowerCase();
      const foreign = Object.values(PHRASES).find((p) => p !== phrase && text.includes(p));
      if (foreign) return { ok: false, error: `The action text contains the confirm phrase "${foreign}".` };

      const createdAt = deps.now();
      const window = tier === 3 ? PANEL_WINDOW_MS : input.origin === "telegram" ? TELEGRAM_WINDOW_MS : tier === 1 ? VOICE_WINDOW_MS[1] : VOICE_WINDOW_MS[2];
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
        // Panel approval has its own, longer window; voice windows are also checked against the readback end.
        expiresAt: createdAt + (strict && tier === 2 ? PANEL_WINDOW_MS : window + (input.origin === "voice" ? 60_000 : 0)),
      };
      pending = action;
      return { ok: true, action };
    },

    current() {
      sweep();
      return pending;
    },

    readback(channel) {
      sweep();
      if (!pending) return "";
      if (shown?.id !== pending.id) shown = { id: pending.id, at: deps.now() };
      const lines = [`I will ${pending.summary}.`];
      if (pending.note) lines.push(`Note from the assistant: ${pending.note}`);
      if (panelOnly(pending)) lines.push("Approve it on the panel.");
      else if (channel === "telegram") lines.push("Reply yes within 2 minutes.");
      else if (pending.tier === 2 && pending.phrase) lines.push(`Say '${pending.phrase}' to confirm.`);
      else lines.push("Shall I?");
      return lines.join("\n");
    },

    async respond(reply) {
      sweep();
      const action = pending;
      if (!action) return { handled: false };
      const text = normalise(reply.text);
      // Nothing counts before the readback went out: a "yes" meant for something else must not confirm this.
      if (shown?.id !== action.id) return { handled: false };

      if (isNo(reply.text)) {
        pending = undefined;
        return { handled: true, reply: "Cancelled." };
      }
      if (panelOnly(action)) {
        return text === "yes" || (action.phrase !== undefined && text === action.phrase)
          ? { handled: true, reply: "Open the panel to approve this." }
          : { handled: false };
      }

      if (reply.channel === "telegram") {
        if (action.origin !== "telegram") return { handled: false };
        if (reply.at > action.expiresAt) {
          pending = undefined;
          return { handled: false };
        }
        if (text === "yes") return run(action);
      } else {
        // Voice: same room, after the readback and a quiet gap, inside the window.
        if (action.origin !== "voice" || reply.room !== action.room) return { handled: true };
        // Without a measured end of the readback, assume it takes 3 s from when it was handed out.
        // An end time from before this readback was handed out belongs to an older readback.
        const ended = reply.readbackEndedAt !== undefined && reply.readbackEndedAt >= shown.at ? reply.readbackEndedAt : shown.at + 3_000;
        if (reply.at < ended + VOICE_QUIET_GAP_MS) return { handled: true }; // the speaker hearing itself, or too early
        const window = VOICE_WINDOW_MS[action.tier === 1 ? 1 : 2];
        if (reply.at - ended > window) {
          pending = undefined;
          return { handled: false };
        }
        const confirmed = action.tier === 1 ? text === "yes" : text === action.phrase;
        if (confirmed) return run(action);
      }

      // Anything else cancels. A near-yes gets a short hint so it does not reach the model as a new request.
      pending = undefined;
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

    async approveOnPanel(id) {
      sweep();
      if (!pending || pending.id !== id) return { handled: false };
      return run(pending);
    },

    async denyOnPanel(id) {
      if (pending?.id === id) pending = undefined;
      return { handled: true, reply: "Cancelled." };
    },

    cancel() {
      pending = undefined;
    },

    setStrictMode(on) {
      strict = on;
    },
  };
}
