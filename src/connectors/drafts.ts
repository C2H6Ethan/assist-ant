import { mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { squash } from "../text/squash.ts";
import { writeAtomic } from "../storage/atomic-file.ts";
import { parseAppAddress } from "./egress.ts";
import { parseManifest, type Manifest } from "./manifest.ts";

/** A connector the assistant drafted at the owner's request (ADR 0011, tier 2). It is data, never code, and nobody reviewed it. */
export interface Draft {
  manifest: Manifest;
  baseUrl: string;
  /** The changes the owner has allowed, one at a time. */
  allowedWrites: string[];
}

export interface Drafts {
  /** Saves a draft, replacing one with the same id. Allowed changes start over. */
  save(manifest: unknown, baseUrl: string): { ok: true; id: string } | { ok: false; errors: string[] };
  list(): Draft[];
  /** The connector as it may be used: only the changes the owner allowed. */
  usable(id: string): Manifest | undefined;
  allowWrite(id: string, write: string): boolean;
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

function problems(input: unknown, baseUrl: string, taken: ReadonlySet<string>): { manifest: Manifest } | { errors: string[] } {
  const address = parseAppAddress(baseUrl);
  if (!address.ok) return { errors: [address.error] };
  const parsed = parseManifest(input);
  if (!parsed.ok) return { errors: parsed.errors };
  const { id, secrets, reads, writes } = parsed.manifest;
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
      const allowed = Array.isArray(stored.allowedWrites) ? stored.allowedWrites.filter((w) => checked.manifest.writes.some((x) => x.id === w)) : [];
      return [{ manifest: checked.manifest, baseUrl: String(stored.baseUrl), allowedWrites: allowed }];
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

  return {
    save(input, baseUrl) {
      const checked = problems(input, baseUrl, taken);
      if ("errors" in checked) return { ok: false, errors: checked.errors };
      if (deps.inUse?.(checked.manifest.id)) return { ok: false, errors: [`"${checked.manifest.id}" is already added or waiting for approval. The owner removes it first, on the Dashboard`] };
      if (!drafts.has(checked.manifest.id) && drafts.size >= MAX_DRAFTS) return { ok: false, errors: [`there are already ${MAX_DRAFTS} drafts. The owner deletes one first, on the Dashboard`] };
      keep({ manifest: checked.manifest, baseUrl, allowedWrites: [] });
      return { ok: true, id: checked.manifest.id };
    },
    list: () => [...drafts.values()],
    usable(id) {
      const draft = drafts.get(id);
      return draft && { ...draft.manifest, writes: draft.manifest.writes.filter((w) => draft.allowedWrites.includes(w.id)) };
    },
    allowWrite(id, write) {
      const draft = drafts.get(id);
      if (!draft?.manifest.writes.some((w) => w.id === write)) return false;
      keep({ ...draft, allowedWrites: [...new Set([...draft.allowedWrites, write])] });
      return true;
    },
    remove(id) {
      if (!drafts.delete(id)) return;
      rmSync(file(id), { force: true });
    },
  };
}
