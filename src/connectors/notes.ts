import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";

/** One look-up as the assistant sent it. Never what the service answered. */
export interface Call {
  op: string;
  params: Record<string, unknown>;
  /** Set when it failed: the status or reason, as code words it. */
  problem?: string;
}

/** Tips on using a drafted connector, and the calls they are learned from. */
export interface ConnectorNotes {
  called(connector: string, call: Call): void;
  /** Connectors with a failed call that no note was written from yet. */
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

export function createConnectorNotes({ file }: { file: string }): ConnectorNotes {
  const all = new Map(Object.entries(readJson<Record<string, Stored>>(file, {})));
  const of = (connector: string): Stored => all.get(connector) ?? { calls: [] };
  const save = (connector: string, next: Stored | undefined): void => {
    if (next) all.set(connector, next);
    else all.delete(connector);
    writeAtomic(file, JSON.stringify(Object.fromEntries(all), null, 2));
  };
  return {
    called: (connector, call) => save(connector, { ...of(connector), calls: [...of(connector).calls, call].slice(-MAX_CALLS) }),
    unread: () => [...all].filter(([, s]) => s.calls.some((c) => c.problem !== undefined)).map(([connector, s]) => ({ connector, calls: s.calls })),
    seen: (connector) => save(connector, { ...of(connector), calls: [] }),
    read: (connector) => all.get(connector)?.note,
    keep: (connector, text) => save(connector, { ...of(connector), note: text }),
    clear: (connector) => void (all.has(connector) && save(connector, undefined)),
  };
}
