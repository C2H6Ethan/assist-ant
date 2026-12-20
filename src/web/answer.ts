/** How long one web search may take before it is stopped. */
export const WEB_TIMEOUT_MS = 300_000;

/** The longest web answer the owner is sent. Longer text is cut, so the label always comes with it and a page cannot fill the chat. */
const WEB_ANSWER_LIMIT = 1500;

/** Cut at the last whole line that fits, so an address is not left half. One very long line is cut where the limit falls. */
export function cutAnswer(text: string): string {
  if (text.length <= WEB_ANSWER_LIMIT) return text;
  const fits = text.slice(0, WEB_ANSWER_LIMIT);
  const lineEnd = fits.lastIndexOf("\n");
  return lineEnd > WEB_ANSWER_LIMIT / 2 ? `${fits.slice(0, lineEnd).trimEnd()}\n...` : `${fits.trimEnd()}...`;
}
