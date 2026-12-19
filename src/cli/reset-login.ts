import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { loadConfig } from "../config/load.ts";

// Usage: node src/cli/reset-login.ts
// Sets the Dashboard login aside, so the next person to open the Dashboard creates a new one. Run it only on the computer
// AssistAnt runs on, as the person who installed it. The old file is kept next to it as login.json.old.
const file = join(loadConfig().paths.dataDir, "dashboard", "login.json");
if (!existsSync(file)) {
  console.log("There is no login to reset. Open the Dashboard to create one.");
} else {
  renameSync(file, `${file}.old`);
  console.log("The login was removed. Open the Dashboard now to create a new one. Do it soon: until you do, anyone who can reach the Dashboard can.");
}
