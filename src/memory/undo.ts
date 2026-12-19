export type UndoResult = { ok: true; summary: string } | { ok: false; error: string };

/** Something whose last change can be reversed, such as the fact store or the skill store. */
export interface Undoable {
  undo(): UndoResult;
  lastChangeAt(): number | undefined;
}

/** One "undo" for everything the assistant writes for itself: it reverses whichever change was made last. */
export function createUndoLast(stores: Undoable[]): () => UndoResult {
  return () => {
    const latest = stores
      .map((store) => ({ store, at: store.lastChangeAt() }))
      .filter((entry): entry is { store: Undoable; at: number } => entry.at !== undefined)
      .sort((a, b) => b.at - a.at)[0];
    return latest ? latest.store.undo() : { ok: false, error: "nothing to undo" };
  };
}
