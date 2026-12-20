import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const compose = readFileSync(join(import.meta.dirname, "..", "..", "compose.yaml"), "utf8");
/** One entry of a top-level section, without its comment lines, so a commented-out setting does not count. */
const block = (section: string, name: string): string => {
  const settings = `\n${compose.replace(/^\s*#.*\n/gm, "")}`; // the first section has no line before it
  return new RegExp(`\\n  ${name}:\\n((?:(?:    .*)?\\n)+)`).exec(settings.slice(settings.indexOf(`\n${section}:`)))![1]!;
};
const network = (name: string): string => block("networks", name);
const service = (name: string): string => block("services", name);

describe("the browser", () => {
  // Several shops answer only a browser that draws a window (measured, research.md D6).
  it("runs with a window on a virtual screen, not headless", () => {
    expect(service("browser")).toMatch(/entrypoint: \[.*"\/usr\/bin\/xvfb-run".*"\/app\/cli\.js"/);
    expect(service("browser")).not.toContain("--headless");
  });

  // Headed, the server never closes an idle browser unless told to.
  it("closes when it has been idle", () => {
    expect(service("browser")).toContain('"--idle-timeout", "120000"');
  });
});

describe("the browser's networks", () => {
  it("have no way out, and no address of the computer on them to reach", () => {
    for (const name of ["browser-link", "egress-in"]) {
      expect(network(name), name).toContain("internal: true");
      expect(network(name), name).toContain('com.docker.network.bridge.inhibit_ipv4: "true"');
    }
  });

  it("name the computer for the proxy everywhere, so the browser test is refused there and not merely unable to find it", () => {
    expect(compose).toContain('extra_hosts: ["host.docker.internal:host-gateway"]');
  });
});
