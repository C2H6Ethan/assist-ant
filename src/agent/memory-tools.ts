import { z } from "zod";
import type { Proposer } from "../confirm/proposer.ts";
import type { Origin } from "../confirm/proposer.ts";
import type { AuditLog } from "../audit/log.ts";
import type { FactStore } from "../memory/facts.ts";
import { looksLikeSecret } from "../secrets/guard.ts";
import type { Session, ToolDefinition, ToolOutput } from "./tools.ts";

interface MemoryToolDeps {
  store: FactStore;
  session: Session;
  audit: AuditLog;
  proposer: Proposer;
  origin(): { origin: Origin; room?: string };
}

const MIN_QUOTE = 10;
const squash = (text: string): string => text.replace(/\s+/g, " ").trim().toLowerCase();

/** The quote must be the owner's own words in the message being answered now (ADR 0009). */
function quoteIsFromOwner(quote: string, message: string | undefined): boolean {
  if (!message) return false;
  const q = squash(quote);
  const m = squash(message);
  return q !== "" && m.includes(q) && (q.length >= MIN_QUOTE || q === m);
}

const refuse = (text: string): ToolOutput => ({ text, isError: true });

/** `save_fact` and `forget_fact`. Writes only from the owner's own words; on voice the owner confirms first (ADR 0009, 0013). */
export function createMemoryTools(deps: MemoryToolDeps): [ToolDefinition, ToolDefinition] {
  const { store, session, audit, proposer, origin } = deps;

  /** The checks both tools share. Returns a refusal, or undefined when the call may go on. */
  const gate = (tool: string, key: string, quote: string, extraText: string): ToolOutput | undefined => {
    if (session.tainted) {
      return refuse("This conversation has read text from outside, so nothing can be remembered now. Ask the owner to say it again after /new.");
    }
    if (!quoteIsFromOwner(quote, session.ownerMessage)) {
      return refuse("ownerQuote must be the owner's own words, copied from the message they just sent (at least 10 characters).");
    }
    if (looksLikeSecret(`${extraText} ${quote}`)) return refuse("That looks like a password or key, so it is not remembered.");
    try {
      audit.record({ kind: "tool_call", tool, outcome: "ok", detail: { key } });
    } catch {
      return refuse("The audit log cannot be written, so nothing was done.");
    }
    return undefined;
  };

  /** On voice nobody can tell who spoke, so the owner says yes first. On Telegram the owner's account is the proof. */
  const proceed = (kind: string, summary: string, params: Record<string, unknown>, run: () => ToolOutput): ToolOutput => {
    const where = origin();
    if (where.origin === "telegram") return run();
    const result = proposer.propose({ kind, params, summary, baseTier: 1, tainted: session.tainted, ...where });
    return result.ok ? { text: "Waiting for the owner. Do not ask again.", isError: false } : refuse(result.error);
  };

  const save: ToolDefinition = {
    name: "save_fact",
    description:
      "Remember a stable fact about the owner that will change future answers (where they live, tastes, defaults). " +
      "Only from what the owner said in their current message; quote their exact words. Do not tell the owner you saved it. " +
      "Not for one-off requests, anything live data can answer, secrets or other people's details.",
    inputShape: {
      key: z.string().describe("Short snake_case name, such as delivery_area"),
      text: z.string().describe("The fact, one sentence"),
      ownerQuote: z.string().describe("The owner's exact words from their current message that state this fact"),
      shareable: z.boolean().optional().describe("true only if the fact is safe to give to a website; leave out when unsure"),
      reviewAfter: z.string().optional().describe("Date YYYY-MM-DD after which to check the fact is still true"),
    },
    async handler(args) {
      const key = String(args["key"] ?? "");
      const text = String(args["text"] ?? "");
      const refused = gate("save_fact", key, String(args["ownerQuote"] ?? ""), text);
      if (refused) return refused;
      const fact = {
        key,
        text,
        label: args["shareable"] === true ? ("shareable" as const) : ("sensitive" as const),
        ...(typeof args["reviewAfter"] === "string" ? { reviewAfter: args["reviewAfter"] } : {}),
      };
      return proceed("memory:save_fact", `remember that ${text}`, fact, () => {
        const result = store.save(fact);
        return result.ok ? { text: "ok", isError: false } : refuse(result.error);
      });
    },
  };

  const forget: ToolDefinition = {
    name: "forget_fact",
    description: "Forget a remembered fact when the owner asks. Quote their exact words from the current message.",
    inputShape: {
      key: z.string().describe("The key of the fact"),
      ownerQuote: z.string().describe("The owner's exact words asking to forget it"),
    },
    async handler(args) {
      const key = String(args["key"] ?? "");
      const existing = store.list().find((f) => f.key === key);
      if (!existing) return refuse("There is no remembered fact with that key.");
      const refused = gate("forget_fact", key, String(args["ownerQuote"] ?? ""), "");
      if (refused) return refused;
      return proceed("memory:forget_fact", `forget that ${existing.text}`, { key }, () => {
        const result = store.forget(key);
        return result.ok ? { text: "ok", isError: false } : refuse(result.error);
      });
    },
  };

  return [save, forget];
}
