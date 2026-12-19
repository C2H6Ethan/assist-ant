export type UndoResult = { ok: true; summary: string } | { ok: false; error: string };

/** Something whose last change can be reversed, such as the fact store or the skill store. */
export interface Undoable {
  undo(): UndoResult;
  peek(): string | undefined;
  lastChangeAt(): number | undefined;
}

export interface UndoLast {
  /** Reverses the change that was made last, in whichever store. */
  undo(): UndoResult;
  /** What `undo` would do right now, in plain words, or undefined when there is nothing to undo. */
  peek(): string | undefined;
}

/** One "undo" for everything the assistant writes for itself. Equal times go to the store listed last. */
export function createUndoLast(stores: Undoable[]): UndoLast {
  const latest = (): Undoable | undefined =>
    stores
      .map((store, order) => ({ store, order, at: store.lastChangeAt() }))
      .filter((entry): entry is { store: Undoable; order: number; at: number } => entry.at !== undefined)
      .sort((a, b) => b.at - a.at || b.order - a.order)[0]?.store;
  return {
    undo: () => latest()?.undo() ?? { ok: false, error: "nothing to undo" },
    peek: () => latest()?.peek(),
  };
}
