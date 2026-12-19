import type { Update } from "grammy/types";
import { isOwner } from "../../core/owner.ts";
import type { Inbound } from "../../core/channel.ts";

const MAX_AGE_MS = 2 * 60 * 1000;

export type Admission =
  | { admitted: true; inbound: Inbound }
  | { admitted: false; reason: string };

/**
 * The owner filter (design.md, Channels). Admits only a new text message sent
 * by the owner in the owner's private chat, written by the owner and sent in the last 2 minutes. Everything else is dropped.
 */
export function admitUpdate(update: Update, ownerId: number, now: number = Date.now()): Admission {
  const m = update.message;
  if (!m) return { admitted: false, reason: "not a new message" };
  if (m.chat.type !== "private") return { admitted: false, reason: "not a private chat" };
  if (!m.from || m.from.is_bot) return { admitted: false, reason: "no human sender" };
  if (!isOwner(m.from.id, m.chat.id, ownerId)) return { admitted: false, reason: "not the owner" };
  if (typeof m.text !== "string") return { admitted: false, reason: "no text" };
  // Text the owner did not write: forwarded, or inserted by an inline bot.
  if (m.forward_origin || m.via_bot) return { admitted: false, reason: "not written by the owner" };
  // A command queued while the assistant was offline must not run later (ADR 0013: confirmations expire).
  if (now - m.date * 1000 > MAX_AGE_MS) return { admitted: false, reason: "too old" };
  return {
    admitted: true,
    inbound: { channel: "telegram", text: m.text, receivedAt: m.date * 1000 },
  };
}
