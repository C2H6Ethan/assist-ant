import { Bot } from "grammy";
import type { Channel, Inbound, Outbound } from "../../core/channel.ts";
import { admitUpdate } from "./admit.ts";
import { splitMessage } from "../../text/split.ts";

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
    for (const part of splitMessage(msg.text, TELEGRAM_LIMIT)) {
      await this.bot.api.sendMessage(this.opts.ownerId, part, { link_preview_options: { is_disabled: true } });
    }
  }
}

const TELEGRAM_LIMIT = 4096;

function errorKind(error: unknown): string {
  return error instanceof Error ? error.name : "error";
}
