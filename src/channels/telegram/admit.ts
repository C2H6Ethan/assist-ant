import type { Update } from "grammy/types";
import { isOwner } from "../../core/owner.ts";
import type { Inbound } from "../../core/channel.ts";

export type Admission =
  | { admitted: true; inbound: Inbound }
  | { admitted: false; reason: string };

/**
 * The owner filter (design.md, Channels). Admits only a new text message sent
 * by the owner in the owner's private chat. Everything else is dropped.
 */
export function admitUpdate(update: Update, ownerId: number): Admission {
  const m = update.message;
  if (!m) return { admitted: false, reason: "not a new message" };
  if (m.chat.type !== "private") return { admitted: false, reason: "not a private chat" };
  if (!m.from || m.from.is_bot) return { admitted: false, reason: "no human sender" };
  if (!isOwner(m.from.id, m.chat.id, ownerId)) return { admitted: false, reason: "not the owner" };
  if (typeof m.text !== "string") return { admitted: false, reason: "no text" };
  return {
    admitted: true,
    inbound: { channel: "telegram", text: m.text, receivedAt: m.date * 1000 },
  };
}
