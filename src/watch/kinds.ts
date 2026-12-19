/** Pending-action kinds that change the stored watches. Pack actions are "<pack>.<operation>" and never contain a colon. */
export const WATCH_KIND = { create: "watch:create", delete: "watch:delete" } as const;
export const isWatchKind = (kind: string): boolean => kind.startsWith("watch:");
