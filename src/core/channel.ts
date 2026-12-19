/** What a channel hands to the core, and what the core hands back (design.md, Channels). */
export interface Inbound {
  channel: "telegram" | "talk" | "voice";
  text: string;
  receivedAt: number;
  /** Voice: the room the utterance came from. */
  room?: string;
  /** Voice: when the last readback finished playing, including the measured output delay. */
  readbackEndedAt?: number;
}

export interface Outbound {
  kind: "reply" | "detail" | "readback" | "status" | "digest";
  text: string;
}

export interface Channel {
  readonly name: Inbound["channel"];
  start(onInbound: (msg: Inbound) => void): Promise<void>;
  stop(): Promise<void>;
  send(msg: Outbound): Promise<void>;
}

/** How the confirmation rules see a channel: Telegram text, or voice (every spoken channel). */
export const originOf = (channel: Inbound["channel"]): "telegram" | "voice" => (channel === "telegram" ? "telegram" : "voice");
