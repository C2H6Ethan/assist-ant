/** The name the browser server has in the agent's tool list. */
export const BROWSER_SERVER = "browser";

/**
 * The only Playwright MCP tools the web agent may call (names read from the running image, tools/list, 2026-12-19).
 * Left out on purpose: `browser_evaluate` and `browser_run_code_unsafe` (run code in the page), `browser_file_upload` and
 * `browser_drop` (send files), `browser_fill_form` (an injected page could make the agent submit a form; typing into a search box stays), network and console readers, screenshots (images are turned off), drag, resize, emulate.
 */
export const BROWSER_TOOLS = [
  "browser_navigate",
  "browser_navigate_back",
  "browser_snapshot",
  "browser_find",
  "browser_click",
  "browser_hover",
  "browser_type",
  "browser_press_key",
  "browser_select_option",
  "browser_wait_for",
  "browser_tabs",
  "browser_close",
] as const;

export const browserToolNames = (): string[] => BROWSER_TOOLS.map((t) => `mcp__${BROWSER_SERVER}__${t}`);
