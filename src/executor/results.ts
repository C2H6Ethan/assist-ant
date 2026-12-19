/** What the owner hears after a confirmed action: one place for the wording. */
export const FAILED = { ok: false, message: "That did not work. Nothing was changed." } as const;
export const done = (summary: string) => ({ ok: true, message: `Done: ${summary}.` }) as const;
