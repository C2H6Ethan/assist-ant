import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A path that can never be written on any system: its "folder" is a regular file. */
export function unwritableAuditPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "unwritable-"));
  const file = join(dir, "a-file");
  writeFileSync(file, "x");
  return join(file, "audit.jsonl");
}
