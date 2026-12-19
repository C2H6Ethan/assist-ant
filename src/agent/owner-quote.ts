const MIN_QUOTE = 10;
const squash = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

/** The quote must be the owner's own words in the message being answered now (ADR 0009): at least 10 characters, or the whole message. */
export function quoteIsFromOwner(quote: string, message: string | undefined): boolean {
  if (!message) return false;
  const q = squash(quote);
  const m = squash(message);
  return q !== "" && m.includes(q) && (q.length >= MIN_QUOTE || q === m);
}
