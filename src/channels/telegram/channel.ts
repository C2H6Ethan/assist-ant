import { Bot } from "grammy";
import type { Channel, Inbound, Outbound } from "../../core/channel.ts";
import { admitUpdate } from "./admit.ts";

export interface TelegramChannelOptions {
  token: string;
  ownerId: number;
  /** Only for tests: a fake Bot API address. */
  apiRoot?: string;
  log?: (line: string) => void;
}

/** Development channel: long polling, owner filter first (design.md, Channels). */
export class TelegramChannel implements Channel {
  readonly name = "telegram" as const;
  private readonly bot: Bot;
  private readonly opts: TelegramChannelOptions;
  private running = false;

  constructor(opts: TelegramChannelOptions) {
    this.opts = opts;
    this.bot = new Bot(opts.token, {
      ...(opts.apiRoot ? { client: { apiRoot: opts.apiRoot } } : {}),
    });
  }

  async start(onInbound: (msg: Inbound) => void): Promise<void> {
    const log = this.opts.log ?? console.log;
    this.bot.use((ctx) => {
      const result = admitUpdate(ctx.update, this.opts.ownerId);
      if (!result.admitted) {
        log(`telegram: dropped update (${result.reason})`);
        return;
      }
      try {
        onInbound(result.inbound);
      } catch (error) {
        // One bad message must not stop the channel. Log the kind of error only.
        log(`telegram: handler failed (${error instanceof Error ? error.name : "error"})`);
      }
    });
    this.bot.catch((error) => log(`telegram: update failed (${errorKind(error.error)})`));
    // grammY's init() and start() retry network errors forever, so a bad token or address would hang.
    // One plain getMe call fails fast. The raw error can contain the API address and so the token,
    // so only its kind is kept.
    await this.bot.api.getMe().catch((error: unknown) => {
      throw new Error(`telegram: could not start (${errorKind(error)})`);
    });
    await new Promise<void>((resolve, reject) => {
      this.bot
        .start({ allowed_updates: ["message"], onStart: () => resolve() })
        .catch((error: unknown) => reject(new Error(`telegram: could not start (${errorKind(error)})`)));
    });
    this.running = true;
  }

  async stop(): Promise<void> {
    if (this.running) await this.bot.stop();
    this.running = false;
  }

  async send(msg: Outbound): Promise<void> {
    for (const part of splitMessage(msg.text)) {
      await this.bot.api.sendMessage(this.opts.ownerId, part, { link_preview_options: { is_disabled: true } });
    }
  }
}

const TELEGRAM_LIMIT = 4096;

/** Cut text into parts of at most 4096 characters, after a line break when one is near. Joining the parts gives the original text. */
function splitMessage(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > TELEGRAM_LIMIT) {
    const cutAt = rest.lastIndexOf("\n", TELEGRAM_LIMIT - 1);
    let end = cutAt > 0 ? cutAt + 1 : TELEGRAM_LIMIT;
    // Never cut between the two halves of a character such as an emoji.
    if (cutAt <= 0 && isHighSurrogate(rest.charCodeAt(end - 1))) end -= 1;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest.length > 0) parts.push(rest);
  return parts;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function errorKind(error: unknown): string {
  return error instanceof Error ? error.name : "error";
}
