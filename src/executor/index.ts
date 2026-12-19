import type { UndoLast } from "../memory/undo.ts";
import type { Executor } from "../confirm/confirmation.ts";
import type { PackWriter } from "../packs/engine.ts";
import type { FactStore } from "../memory/facts.ts";
import type { WatchStore } from "../watch/store.ts";
import { createWatchExecutor } from "./watch-executor.ts";
import { createMemoryExecutor } from "./memory-executor.ts";
import { createPackExecutor } from "./pack-executor.ts";

/** The one executor the confirmation machinery holds. A kind with a prefix such as "memory:" goes to the module that owns the prefix; every other kind is a pack action. */
export function createExecutor(parts: { packs: PackWriter; facts: FactStore; undoLast: UndoLast; watches: WatchStore }): Executor {
  const packs = createPackExecutor(parts.packs);
  const byPrefix: Record<string, Executor> = {
    memory: createMemoryExecutor(parts.facts, parts.undoLast),
    watch: createWatchExecutor(parts.watches),
  };
  return {
    run(action) {
      const prefix = action.kind.split(":")[0] ?? "";
      return action.kind.includes(":") && Object.hasOwn(byPrefix, prefix) ? byPrefix[prefix]!.run(action) : packs.run(action);
    },
  };
}
