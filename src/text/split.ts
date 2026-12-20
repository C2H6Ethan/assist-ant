/** Cut text into parts of at most `limit` characters, after a line break when one is near. Joining the parts gives the original text. */
export function splitMessage(text: string, limit: number): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const cutAt = rest.lastIndexOf("\n", limit - 1);
    let end = cutAt > 0 ? cutAt + 1 : limit;
    // Never cut between the two halves of a character such as an emoji.
    if (cutAt <= 0 && isHighSurrogate(rest.charCodeAt(end - 1))) end -= 1;
    parts.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest.length > 0) parts.push(rest);
  return parts;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}
