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
      botInfo: { id: 1, is_bot: true, first_name: "assistant", username: "assistant_bot" } as never,
      ...(opts.apiRoot ? { client: { apiRoot: opts.apiRoot } } : {}),
    });
  }

  async start(onInbound: (msg: Inbound) => void): Promise<void> {
    this.bot.use((ctx) => {
      const result = admitUpdate(ctx.update, this.opts.ownerId);
      if (result.admitted) onInbound(result.inbound);
      else (this.opts.log ?? console.log)(`telegram: dropped update (${result.reason})`);
    });
    await new Promise<void>((resolve, reject) => {
      this.bot
        .start({ allowed_updates: ["message"], onStart: () => resolve() })
        .catch(reject);
    });
    this.running = true;
  }

  async stop(): Promise<void> {
    if (this.running) await this.bot.stop();
    this.running = false;
  }

  async send(msg: Outbound): Promise<void> {
    for (const part of splitMessage(msg.text)) {
      await this.bot.api.sendMessage(this.opts.ownerId, part);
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
    const end = cutAt > 0 ? cutAt + 1 : TELEGRAM_LIMIT;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest.length > 0) parts.push(rest);
  return parts;
}
