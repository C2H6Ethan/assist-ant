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

/**
 * The whole sentences of the message that hold the quote, exactly as typed, so a cut-out piece cannot lose a "not".
 * A full stop ends a sentence only before a capital letter that does not follow a short word such as "St.".
 */
export function sentenceWith(quote: string, message: string): string {
  // A line break alone ends nothing: "never assume that" on one line belongs to the next.
  const sentences = squash(message).split(/(?<=[!?]|(?<!\b\p{L}{1,3})\.)\s+(?=\p{Lu})/u);
  for (let length = 1; length < sentences.length; length++) {
    for (let start = 0; start + length <= sentences.length; start++) {
      const run = sentences.slice(start, start + length).join(" ");
      if (fold(run).includes(fold(quote))) return run.trim();
    }
  }
  return squash(message);
}
