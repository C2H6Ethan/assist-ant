import type { AuditLog } from "../audit/log.ts";
import type { ConnectorWriter, Install } from "../connectors/engine.ts";
import { writeAtomic } from "../storage/atomic-file.ts";
import { readJson } from "../storage/json-file.ts";
import { dayIn } from "../text/day.ts";
import { breakLinks } from "../text/links.ts";

export interface Way {
  id: string;
  name: string;
}

export type Sent = { ok: true; via: string; name: string } | { ok: false; error: string };

/**
 * The ways a message reaches the owner: every connector that is on and can send one (its destination fixed at set-up),
 * and the built-in chat. The Dashboard is not one of them: nobody waits there.
 */
export interface Ways {
  list(): Way[];
  /** The way the owner said to use always, while it is still there. */
  usual(): string | undefined;
  setUsual(id: string): void;
  /** Sends one message by `via`, else the usual way, else the first; tries it twice, then the others. `outside` breaks up addresses. */
  send(text: string, options?: { via?: string | undefined; outside?: boolean }): Promise<Sent>;
}

export interface WaysDeps {
  file: string;
  installs: () => Install[];
  writer: ConnectorWriter;
  /** The chat channel the program itself runs, when set up. */
  builtIn?: (text: string) => Promise<void>;
  now: () => number;
  timeZone?: string;
  /** Most messages in one day, so nothing can flood the owner. */
  perDay: number;
  audit: Pick<AuditLog, "record">;
}

const BUILT_IN: Way = { id: "built_in_chat", name: "Telegram (built in)" };
const MAX_CHARS = 1000;

interface Stored {
  usual?: string;
  day?: string;
  sent?: number;
}

export function createWays(deps: WaysDeps): Ways {
  const senders = () => [
    ...deps.installs().flatMap((install) => {
      const op = install.manifest.writes.find((w) => w.sends !== undefined);
      if (!op) return [];
      const param = op.params[op.sends!];
      const limit = param?.type === "string" ? (param.maxLength ?? MAX_CHARS) : MAX_CHARS;
      const deliver = async (text: string): Promise<boolean> => (await deps.writer.execute({ connector: install.manifest.id, op: op.id, params: { [op.sends!]: text.slice(0, limit) } })).ok;
      return [{ id: install.manifest.id, name: install.manifest.name ?? install.manifest.title, deliver }];
    }),
    ...(deps.builtIn ? [{ ...BUILT_IN, deliver: async (text: string) => (await deps.builtIn!(text), true) }] : []),
  ];
  const read = (): Stored => readJson<Stored>(deps.file, {});
  const save = (next: Stored): void => writeAtomic(deps.file, JSON.stringify(next));
  const usual = (): string | undefined => {
    const chosen = read().usual;
    return senders().some((s) => s.id === chosen) ? chosen : undefined;
  };

  return {
    list: () => senders().map(({ id, name }) => ({ id, name })),
    usual,
    setUsual: (id) => save({ ...read(), usual: id }),
    async send(text, options = {}) {
      const all = senders();
      if (all.length === 0) return { ok: false, error: "nothing is connected that can send a message" };
      const stored = read();
      const day = dayIn(deps.now(), deps.timeZone);
      const already = stored.day === day ? (stored.sent ?? 0) : 0;
      if (already >= deps.perDay) return { ok: false, error: "enough messages were sent today" };
      save({ ...stored, day, sent: already + 1 });
      const first = options.via ?? usual();
      const order = [...all.filter((s) => s.id === first), ...all.filter((s) => s.id !== first)];
      const body = options.outside ? breakLinks(text) : text;
      for (const [position, way] of order.entries()) {
        for (let attempt = 0; attempt < (position === 0 ? 2 : 1); attempt++) {
          const delivered = await way.deliver(body).catch(() => false);
          deps.audit.record({ kind: "message", op: way.id, outcome: delivered ? "ok" : "failed" });
          if (delivered) return { ok: true, via: way.id, name: way.name };
        }
      }
      return { ok: false, error: "sending did not work" };
    },
  };
}
