import { describe, expect, it } from "vitest";
import { renderReply } from "../../src/dashboard/markdown.ts";

describe("showing a reply", () => {
  it("renders bold, code, lists, headings and paragraphs", () => {
    expect(renderReply("Here:\n\n- **Connect** a `key`\n- Read\n\n1. one\n2. two\n\n## Next\nWhat now?")).toBe(
      "<p>Here:</p><ul><li><strong>Connect</strong> a <code>key</code></li><li>Read</li></ul><ol><li>one</li><li>two</li></ol><p><strong>Next</strong></p><p>What now?</p>",
    );
  });

  it("keeps line breaks inside a paragraph and a list item that runs on", () => {
    expect(renderReply("a\nb")).toBe("<p>a<br>b</p>");
    expect(renderReply("- a\n  more")).toBe("<ul><li>a<br>more</li></ul>");
  });

  it("never lets the text become markup or a link of its own", () => {
    const html = renderReply('<script>x</script> [click](javascript:alert(1)) <img src=x onerror=1> **<b>**');
    expect(html).not.toMatch(/<script|<img|<a |<b>/);
    expect(html).toContain("&lt;script&gt;");
  });

  it("keeps the numbering of a list that is interrupted or spaced out", () => {
    expect(renderReply("1. a\n\n2. b")).toBe("<ol><li>a</li><li>b</li></ol>");
    expect(renderReply("1. a\n- x\n2. b")).toBe('<ol><li>a</li></ol><ul><li>x</li></ul><ol start="2"><li>b</li></ol>');
  });

  it("leaves what is in code exactly as written", () => {
    expect(renderReply("use `**/*.ts` or `**/*.js`")).toBe("<p>use <code>**/*.ts</code> or <code>**/*.js</code></p>");
  });

  it("leaves stars that are not a pair as they are", () => {
    expect(renderReply("2 * 3 ** 4")).toBe("<p>2 * 3 ** 4</p>");
  });
});
