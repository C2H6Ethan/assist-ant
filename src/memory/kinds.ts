/** The kinds of pending action that change what the assistant remembers. Pack actions are "<pack>.<operation>", which can never contain a colon. */
export const MEMORY_KIND = {
  save: "memory:save_fact",
  forget: "memory:forget_fact",
  undo: "memory:undo",
} as const;

export const isMemoryKind = (kind: string): boolean => kind.startsWith("memory:");
