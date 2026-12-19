import type { UndoResult } from "../memory/undo.ts";
import type { Executor } from "../confirm/confirmation.ts";
import type { PackWriter } from "../packs/engine.ts";
import type { FactStore } from "../memory/facts.ts";
import { isMemoryKind } from "../memory/kinds.ts";
import { createMemoryExecutor } from "./memory-executor.ts";
import { createPackExecutor } from "./pack-executor.ts";

/** The one executor the confirmation machinery holds. It sends each kind of action to the module that owns it. */
export function createExecutor(parts: { packs: PackWriter; facts: FactStore; undoLast: () => UndoResult }): Executor {
  const packs = createPackExecutor(parts.packs);
  const memory = createMemoryExecutor(parts.facts, parts.undoLast);
  return { run: (action) => (isMemoryKind(action.kind) ? memory.run(action) : packs.run(action)) };
}
