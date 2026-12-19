/** Pending-action kinds that change the stored watches. Connector actions are "<connector>.<operation>" and never contain a colon. */
export const WATCH_KIND = { create: "watch:create", delete: "watch:delete" } as const;
