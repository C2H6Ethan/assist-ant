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
  it("says reads happen without asking, and each change says how it is confirmed", () => {
    const abilities = abilitiesOf(manifest("sonarr"));
    expect(abilities[0]).toMatchObject({ text: "Look things up", how: "Without asking.", detail: expect.stringContaining("Every show") });
    const remove = abilities.find((a) => a.text.includes("delete its files"));
    expect(remove?.how).toBe("Only after you say a set phrase, such as “delete it”.");
    const add = abilities.find((a) => a.text.toLowerCase().startsWith("add"));
    expect(add?.how).toBe("Only after you say yes.");
  });

  it("lists every change the manifest has, so none is hidden from the owner", () => {
    for (const id of ["sonarr", "radarr", "homeassistant", "docker"]) {
      const m = manifest(id);
      expect(abilitiesOf(m).filter((a) => a.how !== "Without asking.").length, id).toBe(m.writes.length);
    }
  });

  it("groups the reads into one line", () => {
    const abilities = abilitiesOf(manifest("homeassistant"));
    expect(abilities.filter((a) => a.how === "Without asking.")).toHaveLength(1);
  });
});
