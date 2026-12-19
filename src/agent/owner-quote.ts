import { squash } from "../text/squash.ts";
const MIN_QUOTE = 10;
const fold = (text: string): string => squash(text).toLowerCase();

/** The quote must be the owner's own words in the message being answered now (ADR 0009): at least 10 characters, or the whole message. */
export function quoteIsFromOwner(quote: string, message: string | undefined): boolean {
  if (!message) return false;
  const q = fold(quote);
  const m = fold(message);
  return q !== "" && m.includes(q) && (q.length >= MIN_QUOTE || q === m);
}
