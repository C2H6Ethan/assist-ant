import { writeFileSync } from "node:fs";
import { loadConfig } from "./config/load.ts";

// S0: load the config, then keep a heartbeat so the container health check
// has something to read. No channel, agent or tools yet.
const config = loadConfig();
const heartbeatPath = process.env["HEARTBEAT_PATH"] ?? "/tmp/heartbeat";

function beat(): void {
  writeFileSync(heartbeatPath, String(Date.now()));
}

beat();
setInterval(beat, 30_000);
console.log(`nas-assistant S0 skeleton running (time zone ${config.timeZone})`);
