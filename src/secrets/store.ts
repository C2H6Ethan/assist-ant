import { chmodSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { MIN_SECRET_LENGTH } from "./scrub.ts";

const SAFE_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;

export interface SecretStore {
  get(connector: string, name: string): string | undefined;
  set(connector: string, name: string, value: string): void;
  remove(connector: string, name: string): void;
  removeConnector(connector: string): void;
  /** The last four characters, for the dashboard ("ends in 5678"). Never the whole value. */
  hint(connector: string, name: string): string | undefined;
  /** Every stored value, so other output can be scrubbed. Never shown. */
  allValues(): string[];
}

/** One file per secret, readable only by the owner of the process. */
export function createFileSecretStore(dir: string): SecretStore {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);

  const fileFor = (connector: string, name: string): string => {
    if (!SAFE_NAME.test(connector) || !SAFE_NAME.test(name)) throw new Error("invalid connector or secret name");
    return join(dir, `${connector}.${name}`);
  };
  const read = (path: string): string | undefined => {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
  };

  return {
    get: (connector, name) => read(fileFor(connector, name)),
    set(connector, name, value) {
      const path = fileFor(connector, name);
      if (value.length < MIN_SECRET_LENGTH) throw new Error(`a secret must be at least ${MIN_SECRET_LENGTH} characters`);
      const temp = `${path}.${randomUUID()}.tmp`;
      writeFileSync(temp, value, { mode: 0o600 });
      chmodSync(temp, 0o600);
      renameSync(temp, path);
    },
    remove: (connector, name) => rmSync(fileFor(connector, name), { force: true }),
    removeConnector(connector) {
      if (!SAFE_NAME.test(connector)) throw new Error("invalid connector name");
      for (const file of readdirSync(dir)) if (file.startsWith(`${connector}.`)) rmSync(join(dir, file), { force: true });
    },
    hint(connector, name) {
      const value = read(fileFor(connector, name));
      return value === undefined ? undefined : `…${value.slice(-4)}`;
    },
    allValues: () =>
      readdirSync(dir)
        .filter((file) => !file.endsWith(".tmp"))
        .map((file) => read(join(dir, file)))
        .filter((v): v is string => v !== undefined && v.length > 0),
  };
}
