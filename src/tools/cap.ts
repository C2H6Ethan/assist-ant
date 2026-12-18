/** Cap a tool result at `maxBytes` of UTF-8 and say so when it was cut. */
export function capResult(text: string, maxBytes = 8192): string {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  const cut = bytes.subarray(0, maxBytes).toString("utf8").replace(/�+$/, "");
  return `${cut}\n[result cut at ${maxBytes} bytes: narrow the query]`;
}
