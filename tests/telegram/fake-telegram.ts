import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** A tiny fake of the Telegram Bot API: queued updates in, recorded sends out. */
export class FakeTelegram {
  readonly sent: { chat_id: number; text: string }[] = [];
  private queue: object[] = [];
  private nextId = 1;
  private server: Server | undefined;
  apiRoot = "";

  async listen(): Promise<void> {
    this.server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const method = req.url?.split("/").pop() ?? "";
        const json = (result: unknown) => {
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ ok: true, result }));
        };
        if (method === "getUpdates") {
          setTimeout(() => {
            const batch = this.queue;
            this.queue = [];
            json(batch);
          }, 50);
        } else if (method === "getMe") {
          json({ id: 1, is_bot: true, first_name: "assistant", username: "assistant_bot" });
        } else if (method === "sendMessage") {
          const p = JSON.parse(body) as { chat_id: number; text: string };
          this.sent.push({ chat_id: p.chat_id, text: p.text });
          json({ message_id: 1, date: 0, chat: { id: p.chat_id, type: "private" }, text: p.text });
        } else {
          json(true);
        }
      });
    });
    await new Promise<void>((r) => this.server!.listen(0, "127.0.0.1", r));
    this.apiRoot = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async close(): Promise<void> {
    await new Promise<void>((r) => this.server?.close(() => r()));
  }

  /** Queue an update; `update_id` is assigned here. */
  push(update: object): void {
    this.queue.push({ update_id: this.nextId++, ...update });
  }

  /** A text message as the Bot API delivers it. */
  static message(from: number, chat: number, text: string, chatType = "private"): object {
    return {
      message: {
        message_id: 1,
        date: Math.floor(Date.now() / 1000),
        chat: { id: chat, type: chatType, first_name: "X" },
        from: { id: from, is_bot: false, first_name: "X" },
        text,
      },
    };
  }
}
