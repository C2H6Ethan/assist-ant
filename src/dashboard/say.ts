/** The most that is read aloud of one answer; the rest stays on the screen. */
export const MAX_SPOKEN_CHARS = 450;
const REST_ON_SCREEN = "The rest is on the screen.";

/**
 * What a speaker should say for an answer written for the screen: no links, no list of sources, no markup, and not too long.
 * The full text always stays in the conversation on the page.
 */
export function forSpeaking(answer: string): string {
  const withoutSources = answer.split(/\r?\n/).reduce<{ lines: string[]; done: boolean }>(
    (kept, line) => (kept.done || /^\W*sources?\W*$/i.test(line.trim()) ? { ...kept, done: true } : { lines: [...kept.lines, line], done: false }),
    { lines: [], done: false },
  ).lines;
  const sentences = withoutSources
    .map((line) =>
      line
        .replace(/^From the web \([^)]*\)[^\n]*?:?\s*$/, "From the web.")
        .replace(/\(?\s*https?:\/\/\S+?\s*\)?(?=[\s,;]|$)/g, "")
        .replace(/^\s*(#{1,6}\s+|[-*•]\s+|\d+[.)]\s+)/, "")
        .replace(/\*\*|__|`/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter((line) => line !== "")
    .map((line) => (/[.!?:]$/.test(line) ? line : `${line}.`))
    .join(" ")
    .match(/[^.!?]+[.!?]+\s*/g) ?? [];
  let said = "";
  for (const sentence of sentences) {
    if (said !== "" && said.length + sentence.length > MAX_SPOKEN_CHARS) return `${said.trim()} ${REST_ON_SCREEN}`;
    said += sentence;
  }
  return said.trim();
}
