import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createStrictMode } from "../../src/settings/strict-mode.ts";

const file = () => join(mkdtempSync(join(tmpdir(), "strict-")), "settings.json");

describe("strict mode setting", () => {
  it("is off until the owner turns it on", () => {
    expect(createStrictMode(file()).isOn()).toBe(false);
  });

  it("stays as set after a restart", () => {
    const path = file();
    createStrictMode(path).set(true);
    expect(createStrictMode(path).isOn()).toBe(true);
    createStrictMode(path).set(false);
    expect(createStrictMode(path).isOn()).toBe(false);
  });

  it("tells whoever listens when it changes, once per real change", () => {
    const strict = createStrictMode(file());
    const seen: boolean[] = [];
    strict.onChange((on) => seen.push(on));
    strict.set(true);
    strict.set(true);
    strict.set(false);
    expect(seen).toEqual([true, false]);
  });

  it("a damaged file means the safer setting: on", () => {
    const path = file();
    writeFileSync(path, "{not json");
    expect(createStrictMode(path).isOn()).toBe(true);
  });

  it("a file with an unexpected value means on", () => {
    const path = file();
    writeFileSync(path, JSON.stringify({ strictMode: "maybe" }));
    expect(createStrictMode(path).isOn()).toBe(true);
  });

  it("a damaged file stays on after the next restart too", () => {
    const path = file();
    writeFileSync(path, "{not json");
    expect(createStrictMode(path).isOn()).toBe(true);
    expect(createStrictMode(path).isOn()).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({ strictMode: true });
  });

  it("a file that holds null does not crash the start", () => {
    const path = file();
    writeFileSync(path, "null");
    expect(createStrictMode(path).isOn()).toBe(true);
  });
});
