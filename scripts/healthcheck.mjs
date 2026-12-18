// Container health check: fails if the heartbeat file is missing or older than 90 s.
import { statSync } from "node:fs";

const path = process.env.HEARTBEAT_PATH ?? "/tmp/heartbeat";
try {
  const age = Date.now() - statSync(path).mtimeMs;
  process.exit(age < 90_000 ? 0 : 1);
} catch {
  process.exit(1);
}
