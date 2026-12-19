import { describe, expect, it } from "vitest";
import { BROWSER_SERVER, BROWSER_TOOLS, browserToolNames } from "../../src/web/browser-tools.ts";

describe("browser tool allow-list", () => {
  it("offers browsing tools by their full server-prefixed name", () => {
    expect(browserToolNames()).toContain(`mcp__${BROWSER_SERVER}__browser_navigate`);
    expect(browserToolNames()).toHaveLength(BROWSER_TOOLS.length);
  });

  it("leaves out everything that runs code, reads or sends files, or reaches beyond the page", () => {
    for (const banned of ["browser_evaluate", "browser_run_code_unsafe", "browser_file_upload", "browser_drop", "browser_network_requests", "browser_network_request", "browser_console_messages", "browser_take_screenshot", "browser_fill_form", "browser_drag", "browser_resize", "browser_emulate_media"]) {
      expect(BROWSER_TOOLS).not.toContain(banned);
    }
  });
});
