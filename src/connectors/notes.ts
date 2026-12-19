import { looksPersonal } from "../memory/provenance.ts";
import { looksLikeSecret } from "../secrets/guard.ts";
import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";

/** One look-up as the assistant sent it. Never what the service answered. */
export interface Call {
  op: string;
  params: Record<string, unknown>;
  /** Set when it failed: the status or reason, as code words it. */
  problem?: string;
  /** For a call that worked: the shape of the answer (`shapeOf`), and whether it held nothing. */
  answer?: string;
  empty?: boolean;
}

/** Tips on using a drafted connector, and the calls they are learned from. */
export interface ConnectorNotes {
  called(connector: string, call: Call): void;
  /** Connectors with a failed or empty call that no note was written from yet. */
  unread(): { connector: string; calls: Call[] }[];
  /** The calls of a connector have been looked at. */
  seen(connector: string): void;
  read(connector: string): string | undefined;
  keep(connector: string, text: string): void;
  clear(connector: string): void;
}

interface Stored {
  note?: string | undefined;
  calls: Call[];
}

const MAX_CALLS = 30;
const MAX_SHAPE = 300;

const MAX_VALUE = 60;

/** A value is stored only when it is short and neither a key nor personal: too little room for a planted instruction, and nothing private in a file. */
const keepable = (value: unknown): unknown =>
  typeof value === "number" || typeof value === "boolean" || (typeof value === "string" && value.length <= MAX_VALUE && !looksLikeSecret(value) && !looksPersonal(value)) ? value : "(left out)";

const holdsNothing = (data: unknown): boolean =>
  data === null || data === undefined || data === "" || (typeof data === "object" && Object.values(data).every(holdsNothing));

const shape = (data: unknown): string => {
  if (data === null || data === undefined) return "nothing";
  if (Array.isArray(data)) return data.length === 0 ? "0 items" : `${data.length} x ${shape(data[0])}`;
  if (typeof data === "object") return `{${Object.entries(data).map(([key, value]) => `${key}: ${shape(value)}`).join(", ")}}`;
  return typeof data === "number" ? "number" : typeof data === "boolean" ? "yes/no" : "text";
};

/** What an answer looked like, with none of its text or numbers. The field names are the ones the connector keeps, not the service's choice. */
export const shapeOf = (data: unknown): { text: string; empty: boolean } => ({ text: shape(data).slice(0, MAX_SHAPE), empty: holdsNothing(data) });

export function createConnectorNotes({ file }: { file: string }): ConnectorNotes {
  const all = new Map(Object.entries(readJson<Record<string, Stored>>(file, {})));
  const of = (connector: string): Stored => all.get(connector) ?? { calls: [] };
  const save = (connector: string, next: Stored | undefined): void => {
    if (next) all.set(connector, next);
    else all.delete(connector);
    writeAtomic(file, JSON.stringify(Object.fromEntries(all), null, 2));
  };
  return {
    called: (connector, call) => {
      const params = Object.fromEntries(Object.entries(call.params).map(([key, value]) => [key, keepable(value)]));
      save(connector, { ...of(connector), calls: [...of(connector).calls, { ...call, params }].slice(-MAX_CALLS) });
    },
    unread: () => [...all].filter(([, s]) => s.calls.some((c) => c.problem !== undefined || c.empty === true)).map(([connector, s]) => ({ connector, calls: s.calls })),
    seen: (connector) => save(connector, { ...of(connector), calls: [] }),
    read: (connector) => all.get(connector)?.note,
    keep: (connector, text) => save(connector, { ...of(connector), note: text }),
    clear: (connector) => void (all.has(connector) && save(connector, undefined)),
  };
}
