import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseConfig, withBrowser } from "../../src/config/load.ts";
import { createWebSearch } from "../../src/web/search.ts";

const file = () => join(mkdtempSync(join(tmpdir(), "web-")), "web.json");
const rig = (path = file(), configured = true) => {
  let checks = 0;
  let changes = 0;
  const web = createWebSearch({ path, configured, check: async () => (checks++, { ok: true, problems: [] }), onChange: () => void changes++ });
  return { web, checks: () => checks, changes: () => changes, path };
};

describe("web search", () => {
  it("is on unless the owner turned it off, once the browser passed its test", async () => {
    const { web } = rig();
    expect(web.status()).toMatchObject({ on: true, enabled: false });
    await web.tick();
    expect(web.status()).toMatchObject({ on: true, enabled: true });
  });

  it("stays off across restarts, tests nothing meanwhile, and tests again when turned on", async () => {
    const first = rig();
    await first.web.tick();
    await first.web.set(false);
    expect(first.web.status()).toMatchObject({ on: false, enabled: false });
    expect(first.changes()).toBe(2);
    const again = rig(first.path);
    await again.web.tick();
    expect(again.checks()).toBe(0);
    await again.web.set(true);
    expect(again.web.status().enabled).toBe(true);
    expect(again.checks()).toBe(1);
  });

  it("is built into a Docker install: the environment names the browser, a config file still wins", () => {
    const env = { WEB_BROWSER_URL: "http://browser:8931/mcp" };
    expect(withBrowser(parseConfig("{}", "c"), env).web).toEqual({ browserUrl: env.WEB_BROWSER_URL });
    expect(withBrowser(parseConfig('{"web":{"browserUrl":"http://other:1/mcp"}}', "c"), env).web!.browserUrl).toBe("http://other:1/mcp");
    expect(withBrowser(parseConfig("{}", "c"), {}).web).toBeUndefined();
  });
});
