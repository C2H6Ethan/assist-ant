import { readFileSync, writeFileSync } from "node:fs";
import { loadConfig } from "./config/load.ts";
import { TelegramChannel } from "./channels/telegram/channel.ts";

// S0: load the config, then keep a heartbeat so the container health check
// has something to read. No channel, agent or tools yet.
const config = loadConfig();
const heartbeatPath = process.env["HEARTBEAT_PATH"] ?? "/tmp/heartbeat";

function beat(): void {
  writeFileSync(heartbeatPath, String(Date.now()));
}

beat();
setInterval(beat, 30_000);
console.log(`nas-assistant running (time zone ${config.timeZone})`);

// S2: the Telegram development channel. It starts only when a token file is
// given. Until the agent exists (S3), it answers with a fixed line.
const tokenFile = process.env["TELEGRAM_TOKEN_FILE"];
if (tokenFile) {
  const telegram = new TelegramChannel({
    token: readFileSync(tokenFile, "utf8").trim(),
    ownerId: config.ownerTelegramId,
  });
  await telegram.start((msg) => {
    console.log(`telegram: message from the owner (${msg.text.length} characters)`);
    telegram
      .send({ kind: "reply", text: "I received your message. The assistant is not connected yet." })
      .catch(() => console.log("telegram: could not send a reply"));
  });
  console.log("telegram channel started");
}
