import { esc } from "./html.ts";

/**
 * The little markdown the assistant writes: paragraphs, lists, headings, bold and code. The text is escaped first, so it
 * can only ever become these tags. Links stay plain text: a reply may carry an address from outside.
 */
export function renderReply(text: string): string {
  const inline = (line: string): string =>
    esc(line)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>");
  const blocks: { tag: "p" | "ul" | "ol"; items: string[] }[] = [];
  let open = false;
  for (const line of text.split("\n")) {
    const item = /^\s*(?:([-*])|\d+[.)])\s+(.*)$/.exec(line);
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const last = open ? blocks.at(-1) : undefined;
    if (!line.trim()) open = false;
    else if (heading) {
      blocks.push({ tag: "p", items: [`<strong>${inline(heading[1]!)}</strong>`] });
      open = false;
    } else if (item) {
      const tag = item[1] ? "ul" : "ol";
      if (last?.tag === tag) last.items.push(inline(item[2]!));
      else blocks.push({ tag, items: [inline(item[2]!)] });
      open = true;
    } else if (last && (last.tag === "p" || /^\s/.test(line))) {
      last.items[last.items.length - 1] += `<br>${inline(line.trim())}`;
    } else {
      blocks.push({ tag: "p", items: [inline(line.trim())] });
      open = true;
    }
  }
  return blocks.map((b) => (b.tag === "p" ? `<p>${b.items[0]}</p>` : `<${b.tag}>${b.items.map((i) => `<li>${i}</li>`).join("")}</${b.tag}>`)).join("");
}
