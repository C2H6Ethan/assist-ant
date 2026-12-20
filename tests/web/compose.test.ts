import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const compose = readFileSync(join(import.meta.dirname, "..", "..", "compose.yaml"), "utf8");
const network = (name: string): string => new RegExp(`\\n  ${name}:\\n((?:    .*\\n)+)`).exec(compose.slice(compose.indexOf("\nnetworks:")))![1]!;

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
