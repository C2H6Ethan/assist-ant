import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { squash } from "../text/squash.ts";
import { writeAtomic } from "../storage/atomic-file.ts";
import { parseAppAddress } from "./egress.ts";
import { parseManifest, requestWords, type Manifest } from "./manifest.ts";

/** A connector the assistant drafted at the owner's request (ADR 0011, tier 2). It is data, never code, and nobody reviewed it. */
export interface Draft {
  manifest: Manifest;
  baseUrl: string;
}

export interface Drafts {
  /** Saves a draft, replacing one with the same id. */
  save(manifest: unknown, baseUrl: string): { ok: true; id: string } | { ok: false; errors: string[] };
  list(): Draft[];
  /** A new version of an existing draft, on the same address. Changed look-ups apply at once; anything else is only described, for the owner to approve. */
  repair(manifest: unknown, options?: { ask: boolean }): { ok: true; applied: true; id: string } | { ok: true; applied: false; id: string; changes: string; base: string } | { ok: false; errors: string[] };
  /** Applies a version the owner approved. False when it is not a valid new version, or the draft changed since `base`. */
  replace(manifest: unknown, base: string): boolean;
  remove(id: string): void;
}

const MAX_READS = 20;
const MAX_WRITES = 10;
const MAX_DRAFTS = 30;

/** What code decides for a drafted connector, whatever the draft says: words stay on one line, every answer is outside text, every change needs a set phrase. */
const tighten = (manifest: Manifest): Manifest => ({
  ...manifest,
  title: squash(manifest.title),
  ...(manifest.name ? { name: squash(manifest.name) } : {}),
  ...(manifest.summary ? { summary: squash(manifest.summary) } : {}),
  ...(manifest.keyHelp ? { keyHelp: squash(manifest.keyHelp) } : {}),
  reads: manifest.reads.map((read) => ({ ...read, description: squash(read.description), untrusted: [...new Set([...read.untrusted, ...read.keep])] })),
  writes: manifest.writes.map((write) => ({
    ...write,
    description: squash(write.description),
    confirmationText: squash(write.confirmationText),
    risk: 2 as const,
    phraseKind: write.method === "DELETE" ? ("delete" as const) : (write.phraseKind ?? ("generic" as const)),
  })),
});

/** The parts of a manifest that send data or the key, in one comparable string. */
/** A look-up that a change takes its words or choices from counts too: it decides what the owner is asked to confirm. */
const sensitive = (m: Manifest): string => {
  const used = new Set(m.writes.flatMap((w) => w.checks.map((c) => c.read)));
  return JSON.stringify([m.auth, m.asked ?? [], m.writes, m.reads.filter((r) => used.has(r.id))]);
};

/** A fix changes look-ups that are there. A new one is a new power, so it waits for the owner. */
const addsLookUp = (next: Manifest, current: Manifest): boolean => next.reads.some((r) => !current.reads.some((c) => c.id === r.id));

const versionOf = (m: Manifest): string => createHash("sha256").update(JSON.stringify(m)).digest("hex");

const WORDS = ["title", "name", "summary", "keyHelp", "exampleAddress"];

/** A repair applied without asking changes how things are looked up, never how the connector or a look-up is called. */
const keepWords = (next: Manifest, current: Manifest): Manifest => {
  const before = new Map(current.reads.map((r) => [r.id, r.description]));
  const rest = Object.fromEntries(Object.entries(next).filter(([key]) => !WORDS.includes(key))) as Manifest;
  return {
    ...rest,
    title: current.title,
    ...(current.name ? { name: current.name } : {}),
    ...(current.summary ? { summary: current.summary } : {}),
    ...(current.keyHelp ? { keyHelp: current.keyHelp } : {}),
    ...(current.exampleAddress ? { exampleAddress: current.exampleAddress } : {}),
    reads: rest.reads.map((r) => ({ ...r, description: before.get(r.id) ?? r.description })),
  };
};

/** What the owner is asked to approve, written by code from the new version. */
const describeChanges = (next: Manifest, baseUrl: string): string => {
  const messages = requestWords(next, baseUrl);
  const sign = next.auth.type === "header" ? `the key in the ${next.auth.name} header` : next.auth.type === "bearer" ? "the key as a bearer token" : next.auth.type === "path" ? "the key in the address" : "no key";
  const writes = next.writes.map((w) => `${w.method} ${w.path}${Object.keys(w.fixed.query ?? {}).length + Object.keys(w.fixed.body ?? {}).length ? ` with ${JSON.stringify(w.fixed)}` : ""}`);
  return `${messages ? `it sends messages to you without asking: ${messages}; ` : ""}it sends ${sign}; it looks up: ${next.reads.map((r) => `${r.method} ${r.path}`).join(", ")}; changes it can make: ${writes.length ? writes.join(", ") : "none"}`;
};

function problems(input: unknown, baseUrl: string, taken: ReadonlySet<string>): { manifest: Manifest } | { errors: string[] } {
  const address = parseAppAddress(baseUrl);
  if (!address.ok) return { errors: [address.error] };
  const parsed = parseManifest(input);
  if (!parsed.ok) return { errors: parsed.errors };
  const { id, secrets, reads, writes } = parsed.manifest;
  if (parsed.manifest.helper) return { errors: ["helper: only connectors that come with the project have one"] };
  if (taken.has(id)) return { errors: [`id: "${id}" already comes with the project`] };
  if (secrets.length > 1) return { errors: ["secrets: at most one key"] };
  if (reads.length > MAX_READS || writes.length > MAX_WRITES) return { errors: [`at most ${MAX_READS} reads and ${MAX_WRITES} writes`] };
  return { manifest: tighten(parsed.manifest) };
}

export interface DraftsDeps {
  dir: string;
  /** Ids of the connectors that come with the project. */
  taken: readonly string[];
  /** True while a connector is on, off but added, or waiting to be turned on: its draft must not change under the owner. */
  inUse?: (id: string) => boolean;
}

export function createDrafts(deps: DraftsDeps): Drafts {
  const taken = new Set(deps.taken);
  const file = (id: string): string => join(deps.dir, `${id}.json`);

  const load = (name: string): Draft[] => {
    try {
      const stored = JSON.parse(readFileSync(join(deps.dir, name), "utf8")) as Partial<Draft>;
      const checked = problems(stored.manifest, String(stored.baseUrl), taken);
      if ("errors" in checked || `${checked.manifest.id}.json` !== name) return [];
      return [{ manifest: checked.manifest, baseUrl: String(stored.baseUrl) }];
    } catch {
      return [];
    }
  };
  mkdirSync(deps.dir, { recursive: true, mode: 0o700 });
  const drafts = new Map(
    readdirSync(deps.dir)
      .filter((name) => name.endsWith(".json"))
      .sort()
      .flatMap(load)
      .map((draft) => [draft.manifest.id, draft]),
  );
  const keep = (draft: Draft): void => {
    writeAtomic(file(draft.manifest.id), JSON.stringify(draft, null, 2));
    drafts.set(draft.manifest.id, draft);
  };

  const newVersion = (input: unknown): { current: Draft; manifest: Manifest } | { errors: string[] } => {
    const id = (input as { id?: unknown } | null)?.id;
    const current = typeof id === "string" ? drafts.get(id) : undefined;
    if (!current) return { errors: ["there is no drafted connector with that id"] };
    const checked = problems(input, current.baseUrl, taken);
    if ("errors" in checked) return checked;
    if (JSON.stringify(checked.manifest.secrets) !== JSON.stringify(current.manifest.secrets)) return { errors: ["a repair cannot need a different key. The owner removes the connector and adds it again"] };
    const names = (m: Manifest): string => JSON.stringify((m.asked ?? []).map((a) => a.name));
    if (names(checked.manifest) !== names(current.manifest)) return { errors: ["a repair cannot ask for new values. The owner removes the connector and adds it again"] };
    return { current, manifest: checked.manifest };
  };

  return {
    repair(input, options) {
      const found = newVersion(input);
      if ("errors" in found) return { ok: false, errors: found.errors };
      const { current, manifest } = found;
      if (options?.ask || addsLookUp(manifest, current.manifest) || sensitive(manifest) !== sensitive(current.manifest)) return { ok: true, applied: false, id: manifest.id, changes: describeChanges(manifest, current.baseUrl), base: versionOf(current.manifest) };
      keep({ ...current, manifest: keepWords(manifest, current.manifest) });
      return { ok: true, applied: true, id: manifest.id };
    },
    replace(input, base) {
      const found = newVersion(input);
      if ("errors" in found || versionOf(found.current.manifest) !== base) return false;
      keep({ ...found.current, manifest: found.manifest });
      return true;
    },
    save(input, baseUrl) {
      const checked = problems(input, baseUrl, taken);
      if ("errors" in checked) return { ok: false, errors: checked.errors };
      if (deps.inUse?.(checked.manifest.id)) return { ok: false, errors: [`"${checked.manifest.id}" is already added or waiting for approval. The owner removes it first, on the Dashboard`] };
      if (!drafts.has(checked.manifest.id) && drafts.size >= MAX_DRAFTS) return { ok: false, errors: [`there are already ${MAX_DRAFTS} drafts. The owner deletes one first, on the Dashboard`] };
      keep({ manifest: checked.manifest, baseUrl });
      return { ok: true, id: checked.manifest.id };
    },
    list: () => [...drafts.values()],
    remove(id) {
      if (!drafts.delete(id)) return;
      rmSync(file(id), { force: true });
    },
  };
}
