import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
// @ts-expect-error plain .mjs script without types
import { findHostPaths } from "../scripts/check-host-paths.mjs";

const find = findHostPaths as (roots: string[]) => string[];

function fixture(content: string): string {
  const dir = mkdtempSync(join(tmpdir(), "paths-"));
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "sub", "a.ts"), content);
  return dir;
}

describe("check-host-paths", () => {
  for (const bad of ["/Users/someone/x", "/volume1/docker", "/volume2/media", "/home/user"]) {
    it(`flags ${bad}`, () => {
      const hits = find([fixture(`const p = "${bad}";\n`)]);
      expect(hits).toHaveLength(1);
      expect(hits[0]).toContain("a.ts:1");
    });
  }

  it("passes clean files", () => {
    expect(find([fixture('const p = "/data";\n')])).toEqual([]);
  });

  it("passes on the real repo and exits 0", () => {
    const script = join(import.meta.dirname, "..", "scripts", "check-host-paths.mjs");
    expect(execFileSync("node", [script]).toString()).toContain("check:paths ok");
  });
});
