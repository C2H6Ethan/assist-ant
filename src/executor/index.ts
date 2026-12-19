import type { UndoLast } from "../memory/undo.ts";
import type { Executor } from "../confirm/confirmation.ts";
import type { PackWriter } from "../packs/engine.ts";
import type { FactStore } from "../memory/facts.ts";
import { isMemoryKind } from "../memory/kinds.ts";
import { isWatchKind } from "../watch/kinds.ts";
import type { WatchStore } from "../watch/store.ts";
import { createWatchExecutor } from "./watch-executor.ts";
import { createMemoryExecutor } from "./memory-executor.ts";
import { createPackExecutor } from "./pack-executor.ts";

/** The one executor the confirmation machinery holds. It sends each kind of action to the module that owns it. */
export function createExecutor(parts: { packs: PackWriter; facts: FactStore; undoLast: UndoLast; watches: WatchStore }): Executor {
  const packs = createPackExecutor(parts.packs);
  const memory = createMemoryExecutor(parts.facts, parts.undoLast);
  const watches = createWatchExecutor(parts.watches);
  return { run: (action) => (isMemoryKind(action.kind) ? memory.run(action) : isWatchKind(action.kind) ? watches.run(action) : packs.run(action)) };
}
