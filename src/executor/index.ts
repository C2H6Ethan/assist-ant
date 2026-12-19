import type { InstallStore } from "../connectors/install-store.ts";
import type { BackupStore } from "../backup/store.ts";
import type { StrictMode } from "../settings/strict-mode.ts";
import type { UndoLast } from "../memory/undo.ts";
import type { Executor } from "../confirm/confirmation.ts";
import type { ConnectorWriter } from "../connectors/engine.ts";
import type { FactStore } from "../memory/facts.ts";
import type { WatchStore } from "../watch/store.ts";
import type { WebTaskQueue } from "../web/queue.ts";
import type { Drafts } from "../connectors/drafts.ts";
import { createConnectorsExecutor } from "./connectors-executor.ts";
import { createSettingsExecutor } from "./settings-executor.ts";
import { createBackupExecutor } from "./backup-executor.ts";
import { createWebExecutor } from "./web-executor.ts";
import { createWatchExecutor } from "./watch-executor.ts";
import { createMemoryExecutor } from "./memory-executor.ts";
import { createConnectorExecutor } from "./connector-executor.ts";

/** The one executor the confirmation machinery holds. A kind with a prefix such as "memory:" goes to the module that owns the prefix; every other kind is a connector action. */
export function createExecutor(parts: { connectors: ConnectorWriter; facts: FactStore; undoLast: UndoLast; watches: WatchStore; webTasks: WebTaskQueue; backups: Pick<BackupStore, "restore">; strict: Pick<StrictMode, "set">; installs: { store: Pick<InstallStore, "add" | "update">; drafts: Pick<Drafts, "replace">; onChange: () => void } }): Executor {
  const connectors = createConnectorExecutor(parts.connectors);
  const byPrefix: Record<string, Executor> = {
    memory: createMemoryExecutor(parts.facts, parts.undoLast),
    watch: createWatchExecutor(parts.watches),
    web: createWebExecutor(parts.webTasks),
    backup: createBackupExecutor(parts.backups),
    settings: createSettingsExecutor(parts.strict),
    connectors: createConnectorsExecutor(parts.installs),
  };
  return {
    run(action) {
      const prefix = action.kind.split(":")[0] ?? "";
      return action.kind.includes(":") && Object.hasOwn(byPrefix, prefix) ? byPrefix[prefix]!.run(action) : connectors.run(action);
    },
  };
}
