import { join } from "node:path";
import { createBackup, restoreBackup } from "../backup/backup.ts";
import { loadConfig } from "../config/load.ts";

// Usage: node src/cli/backup.ts create [file]
//        node src/cli/backup.ts restore <file> [--force]
// A backup holds your notes, skills and watches. Secrets are not in it: set them again with set-secret.
const [command, file, flag] = process.argv.slice(2);
const dataDir = loadConfig().paths.dataDir;

if (command === "create") {
  const stamp = new Date().toISOString().slice(0, 10);
  const out = file ?? join(dataDir, "backups", `backup-${stamp}.nasbackup`);
  const { files } = createBackup(dataDir, out);
  console.log(`wrote ${out} (${files.length} files; secrets are not included)`);
} else if (command === "restore" && file) {
  const result = restoreBackup(file, dataDir, { force: flag === "--force" });
  if (!result.ok) {
    console.error(result.error);
    process.exit(1);
  }
  console.log(`restored ${result.files.length} files (stop the assistant first, or it may overwrite them)${result.keptAside ? `; the old ones are in ${result.keptAside}` : ""}`);
} else {
  console.error("usage: node src/cli/backup.ts create [file] | restore <file> [--force]");
  process.exit(2);
}
