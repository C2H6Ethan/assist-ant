/** The browser may open web addresses only. The browser server blocks file: itself; this also stops chrome:, about:, data:, javascript: and the rest before the call reaches it. */
export function onlyWebAddresses(input: unknown): string | undefined {
  const url = typeof input === "object" && input !== null ? (input as Record<string, unknown>)["url"] : undefined;
  if (typeof url !== "string") return "The browser needs a web address.";
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname !== "" ? undefined : "Only http and https addresses may be opened.";
  } catch {
    return "Only full http and https addresses may be opened.";
  }
}
