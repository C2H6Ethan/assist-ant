/** What a channel hands to the core, and what the core hands back (design.md, Channels). */
export interface Inbound {
  channel: "telegram" | "talk" | "voice";
  text: string;
  receivedAt: number;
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
