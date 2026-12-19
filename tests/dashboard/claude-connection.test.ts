import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createClaudeConnection } from "../../src/dashboard/claude-connection.ts";
import { createFileSecretStore } from "../../src/secrets/store.ts";

const fresh = (legacyTokenFile?: string) => {
  const store = createFileSecretStore(mkdtempSync(join(tmpdir(), "claude-")));
  return { store, claude: createClaudeConnection({ store, ...(legacyTokenFile ? { legacyTokenFile } : {}) }) };
};
const OAT = "sk-ant-oat01-abcdefghijklmnopqrstuvwxyz0123456789";
const API = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789";

describe("Claude connection", () => {
  it("is not connected before anything is saved, and gives the agent no credential", () => {
    const { claude } = fresh();
    expect(claude.status()).toEqual({ connected: false });
    expect(claude.env()).toEqual({});
  });

  it("a subscription key becomes the OAuth token of the agent process", () => {
    const { claude } = fresh();
    claude.save("subscription", OAT);
    expect(claude.status()).toEqual({ connected: true, kind: "subscription" });
    expect(claude.env()).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: OAT });
  });

  it("a pay-per-use key becomes the API key of the agent process", () => {
    const { claude } = fresh();
    claude.save("api", API);
    expect(claude.status()).toEqual({ connected: true, kind: "api" });
    expect(claude.env()).toEqual({ ANTHROPIC_API_KEY: API });
  });

  it("keeps only the latest kind, so the agent never has two credentials", () => {
    const { claude } = fresh();
    claude.save("subscription", OAT);
    claude.save("api", API);
    expect(claude.env()).toEqual({ ANTHROPIC_API_KEY: API });
  });

  it("a new key replaces the old one at once, without a restart", () => {
    const { claude } = fresh();
    claude.save("subscription", OAT);
    const second = OAT.replace("abcdef", "uvwxyz");
    claude.save("subscription", second);
    expect(claude.env()).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: second });
  });

  it("still works with the token file of an older install, until a key is saved in the Dashboard", () => {
    const file = join(mkdtempSync(join(tmpdir(), "legacy-")), "token");
    writeFileSync(file, `${OAT}\n`);
    const { claude } = fresh(file);
    expect(claude.status()).toEqual({ connected: true, kind: "subscription" });
    expect(claude.env()).toEqual({ CLAUDE_CODE_OAUTH_TOKEN: OAT });
    claude.save("api", API);
    expect(claude.env()).toEqual({ ANTHROPIC_API_KEY: API });
  });

  it("an empty or missing old token file counts as not connected", () => {
    const file = join(mkdtempSync(join(tmpdir(), "legacy-")), "token");
    writeFileSync(file, "\n");
    expect(fresh(file).claude.status()).toEqual({ connected: false });
    expect(fresh(join(tmpdir(), "does-not-exist-xyz")).claude.status()).toEqual({ connected: false });
  });
});

describe("an old subscription key", () => {
  const DAY = 86_400_000;
  const rig = () => {
    const dir = mkdtempSync(join(tmpdir(), "claude-age-"));
    let time = 0;
    const claude = createClaudeConnection({ store: createFileSecretStore(join(dir, "secrets")), stampFile: join(dir, "claude-key.json"), now: () => time });
    return { claude, advance: (days: number) => void (time += days * DAY) };
  };

  it("is flagged in its last month, since it lasts one year", () => {
    const { claude, advance } = rig();
    claude.save("subscription", OAT);
    advance(330);
    expect(claude.status()).toEqual({ connected: true, kind: "subscription" });
    advance(10);
    expect(claude.status()).toEqual({ connected: true, kind: "subscription", expiresSoon: true });
    claude.save("subscription", OAT);
    expect(claude.status()).toEqual({ connected: true, kind: "subscription" });
  });

  it("never flags a pay-per-use key", () => {
    const { claude, advance } = rig();
    claude.save("api", API);
    advance(1000);
    expect(claude.status()).toEqual({ connected: true, kind: "api" });
  });
});
