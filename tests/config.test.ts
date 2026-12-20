import { mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig, parseConfig } from "../src/config/load.ts";

const examplePath = join(import.meta.dirname, "..", "config", "config.example.json");
const example = readFileSync(examplePath, "utf8");

describe("config loader", () => {
  it("accepts the committed example", () => {
    expect(parseConfig(example, "example").timeZone).toBe("Europe/Zurich");
  });

  it("gives the Dashboard a port and no extra names by default, and takes the owner's Tailscale login", () => {
    expect(parseConfig(example, "example").dashboard).toEqual({ port: 8787, allowedHosts: [] });
    const withOwner = { ...JSON.parse(example), dashboard: { ownerTailscaleLogin: "me@example.com" } };
    expect(parseConfig(JSON.stringify(withOwner), "x").dashboard).toEqual({ port: 8787, allowedHosts: [], ownerTailscaleLogin: "me@example.com" });
  });

  it("needs nothing: an empty file gets working defaults", () => {
    const config = parseConfig("{}", "x");
    expect(config.paths.dataDir).toBe("/data");
    expect(config.ownerTelegramId).toBeUndefined();
    expect(config.connectors).toEqual([]);
    expect(config.models.home).toMatch(/^claude-/);
    // Chat thinks little (it is frequent); writing a connector gets the stronger model (rare, and mistakes annoy).
    expect(config.models.writer).toContain("sonnet");
    expect(config.effort).toEqual({ home: "low", web: "medium", writer: "medium", reflect: "low" });
    expect(config.timeZone).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });

  it("lets one value be changed without repeating the rest", () => {
    const config = parseConfig(JSON.stringify({ limits: { maxFacts: 7 }, timeZone: "Europe/Zurich" }), "x");
    expect(config.limits.maxFacts).toBe(7);
    expect(config.limits.maxLearnedSkills).toBe(30);
  });

  it("still starts with a settings file that names the removed daily limits", () => {
    expect(() => parseConfig(JSON.stringify({ limits: { dailyRequestCap: 100, dailyWebTasks: 20 } }), "x")).not.toThrow();
  });

  it("refuses a time zone that does not exist", () => {
    expect(() => parseConfig(JSON.stringify({ timeZone: "Mars/Olympus" }), "x")).toThrow(/timeZone/);
  });

  it("loads the file named by CONFIG_PATH", () => {
    const dir = mkdtempSync(join(tmpdir(), "cfg-"));
    const file = join(dir, "config.json");
    writeFileSync(file, example);
    expect(loadConfig({ CONFIG_PATH: file }).ownerTelegramId).toBe(123456789);
  });

  it("fails clearly when CONFIG_PATH is missing", () => {
    expect(() => loadConfig({})).toThrow(/CONFIG_PATH is not set/);
  });

  it("fails clearly when the file does not exist", () => {
    expect(() => loadConfig({ CONFIG_PATH: "/nonexistent/config.json" })).toThrow(/cannot read config file/);
  });

  it("fails on bad JSON", () => {
    expect(() => parseConfig("{", "x")).toThrow(ConfigError);
  });

  it("lists the bad key and refuses unknown keys", () => {
    const bad = { ...JSON.parse(example), ownerTelegramId: "abc", extra: 1 };
    expect(() => parseConfig(JSON.stringify(bad), "x")).toThrow(/ownerTelegramId[\s\S]*extra|extra[\s\S]*ownerTelegramId/);
  });
});
