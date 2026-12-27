/** What a channel hands to the core, and what the core hands back (design.md, Channels). */
export interface Inbound {
  channel: "telegram" | "talk" | "voice";
  text: string;
  receivedAt: number;
  /** Voice: the room the utterance came from. */
  room?: string;
  /** Voice: when the last confirmationText finished playing, including the measured output delay. */
  confirmationEndedAt?: number;
  /** Voice: when the owner began to speak, on the core's clock (for a recording: when it arrived minus its length). */
  speechStartedAt?: number;
}

/** A page of the Dashboard the owner should open next. Made by code, never from text the model wrote. */
export interface NextStep {
  label: string;
  path: `/${string}`;
}

export interface Outbound {
  /** Shown as buttons where there is a screen. */
  steps?: NextStep[];
  kind: "reply" | "detail" | "confirmationText" | "status";
  text: string;
}

export interface Channel {
  readonly name: Inbound["channel"];
  start(onInbound: (msg: Inbound) => void): Promise<void>;
  stop(): Promise<void>;
  send(msg: Outbound): Promise<void>;
}

/** How the confirmation rules see a channel: typed by the owner (Telegram, or the logged-in Dashboard) or spoken, which could be anyone in the room. */
export const originOf = (channel: Inbound["channel"]): "telegram" | "voice" => (channel === "voice" ? "voice" : "telegram");
