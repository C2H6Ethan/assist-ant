/** Words of four letters or more, lowercased. Short words carry no meaning worth comparing. */
const contentWords = (text: string): string[] => text.toLowerCase().match(/\p{L}{4,}/gu) ?? [];

/** Who a fact is about. The assistant writes "the owner lives in ...", which the owner never says of themselves. */
const SUBJECT = new Set(["owner", "user"]);

/**
 * Does the text say what the owner's quote said? Most of its content words must start like a word of the quote
 * (the first four letters, so "lives" matches "live"). A fact that talks about something the owner never said is refused,
 * which stops a model that was steered by pasted text from saving its own idea next to an innocent quote.
 */
export function textFollowsQuote(text: string, quote: string, atLeast = 0.7): boolean {
  const all = contentWords(text);
  if (all.length === 0) return true;
  // A text whose only long word is its subject has nothing left to compare, so it is refused.
  // Each word counts once, so repeating a quoted word makes no room for others.
  const words = [...new Set(all.filter((w) => !SUBJECT.has(w)))];
  if (words.length === 0) return false;
  const stems = new Set(contentWords(quote).map((w) => w.slice(0, 4)));
  const matching = words.filter((w) => stems.has(w.slice(0, 4))).length;
  return matching / words.length >= atLeast;
}

const PERSONAL: RegExp[] = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/, // e-mail address
  /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){3,}/, // IBAN
  /\p{L}+(?:strasse|straße|gasse|weg|platz|street|road|avenue|lane|rue)\s*\d+/iu, // street and number in one word
  /\b\d{1,4}\s+\p{L}+\s+(?:street|st|road|rd|avenue|ave|lane|ln|strasse|straße)\b/iu, // 12 Main Street
  /\p{L}+\s+(?:street|road|avenue|lane|strasse|straße|gasse|weg|platz)\s+\d+/iu, // Main Street 12
  /\b(?:rue|via|chemin|strada|calle|avenue|boulevard)\b(?:\s+\p{L}+){1,3}\s+\d+/iu, // Rue du Lac 5, Via Roma 12
];

/** A run of digits with spaces and dashes that is long enough to be a phone or card number and is not a date or a time. */
function hasNumberRun(text: string): boolean {
  return [...text.matchAll(/(?:\+|00)?\d[\d\s().-]{7,}\d/g)].some((m) => !/\d{4}-\d{2}-\d{2}/.test(m[0]) && !/\d{1,2}:\d{2}/.test(text.slice(m.index, m.index + m[0].length + 3)));
}

/** Text that looks like contact or address data. Such a fact is never stored as shareable, whatever the model says. */
export const looksPersonal = (text: string): boolean => hasNumberRun(text) || PERSONAL.some((pattern) => pattern.test(text));
