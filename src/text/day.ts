/** The calendar day (YYYY-MM-DD) of a moment in a time zone. Without a zone, the computer's own. A container often runs in UTC, so the owner's zone must be passed. */
export const dayIn = (ms: number, timeZone?: string): string => new Date(ms).toLocaleDateString("sv", timeZone ? { timeZone } : {});
