import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { abilitiesOf } from "../../src/connectors/abilities.ts";
import { parseManifest } from "../../src/connectors/manifest.ts";

const manifest = (id: string) => {
  const parsed = parseManifest(JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "catalogue", `${id}.json`), "utf8")));
  if (!parsed.ok) throw new Error(parsed.errors.join("; "));
  return parsed.manifest;
};

describe("what an app may do, in plain words, from its manifest", () => {
  it("sorts it by how it is confirmed", () => {
    const groups = abilitiesOf(manifest("sonarr"));
    expect(groups[0]).toMatchObject({ title: "Looks up, without asking" });
    const phrased = groups.find((g) => g.title === "Changes, after you say a set phrase");
    expect(phrased?.items.join()).toContain("(say “delete it”)");
  });

  it("lists every read and change the manifest has, so none is hidden from the owner", () => {
    for (const id of ["sonarr", "radarr", "homeassistant", "docker"]) {
      const m = manifest(id);
      expect(abilitiesOf(m).flatMap((g) => g.items), id).toHaveLength(m.reads.length + m.writes.length);
    }
  });
});
