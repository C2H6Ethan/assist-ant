import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import type { Proposer, Where } from "../confirm/proposer.ts";
import type { FactStore } from "../memory/facts.ts";
import { MEMORY_KIND } from "../memory/kinds.ts";
import type { UndoLast } from "../memory/undo.ts";
import { looksPersonal, textFollowsQuote } from "../memory/provenance.ts";
import { looksLikeSecret } from "../secrets/guard.ts";
import { quoteIsFromOwner, sentenceWith } from "./owner-quote.ts";
import { ok, recordOrRefuse, refuse, WAITING } from "./tool-output.ts";
import type { Session, ToolDefinition, ToolOutput } from "./tools.ts";

interface MemoryToolDeps {
  store: FactStore;
  session: Session;
  audit: AuditLog;
  proposer: Proposer;
  origin(): Where;
  /** Reverses the latest change the assistant made to its own notes (facts or skills). */
  undoLast: UndoLast;
}

/** `save_fact`, `forget_fact` and `undo_last_memory_change`. Only the owner's own words can change what is remembered (after outside text: saved letter for letter); on voice the owner confirms first (ADR 0009, 0013). */
export function createMemoryTools(deps: MemoryToolDeps): ToolDefinition[] {
  const { store, session, audit, proposer, origin, undoLast } = deps;

  /** The checks every memory tool shares. A refusal, or undefined when the call may go on. */
  const gate = (tool: string, quote: string, textToCheck: string, afterOutsideText: "refused" | "allowed" = "refused"): ToolOutput | undefined => {
    if (session.tainted && afterOutsideText === "refused") {
      return refuse("This conversation has read text from outside, so nothing can be forgotten or undone now. Ask the owner to say it again after /new.");
    }
    if (!quoteIsFromOwner(quote, session.ownerMessage)) {
      return refuse("ownerQuote must be the owner's own words, copied from the message they just sent (at least 10 characters).");
    }
    if (looksLikeSecret(`${textToCheck} ${quote}`)) return refuse("That looks like a password or key, so it is not remembered.");
    return recordOrRefuse(audit, { kind: "tool_call", tool }, "The audit log cannot be written, so nothing was done.");
  };

  /** On voice nobody can tell who spoke, so the owner says yes first. On Telegram the owner's account is the proof. */
  const proceed = (kind: string, summary: string, params: Record<string, unknown>, run: () => ToolOutput): ToolOutput => {
    const where = origin();
    if (where.origin === "telegram") return run();
    const result = proposer.propose({ kind, params, summary, baseTier: 1, tainted: session.tainted, ...where });
    return result.ok ? ok(WAITING) : refuse(result.error);
  };

  /** A name no fact has yet, so nothing is replaced. */
  const unusedKey = (): string => {
    const taken = new Set(store.list().map((f) => f.key));
    let n = 1;
    while (taken.has(`said_${n}`)) n++;
    return `said_${n}`;
  };

  const ownerQuote = z.string().describe("The owner's exact words from their current message");

  const save: ToolDefinition = {
    name: "save_fact",
    description:
      "Remember a stable fact about the owner that will change future answers (where they live, tastes, defaults). " +
      "Only from what the owner said in their current message; quote their exact words, and word the fact the way they said it. " +
      "Do not tell the owner you saved it. Not for one-off requests, anything live data can answer, secrets or other people's details. " +
      "Saving under an existing key replaces that fact, which is how to correct one.",
    inputShape: {
      key: z.string().describe("Short snake_case name, such as delivery_area"),
      text: z.string().describe("The fact, one short sentence that follows the owner's words"),
      ownerQuote: ownerQuote.describe("The owner's exact words from their current message that state this fact"),
      shareable: z.boolean().optional().describe("true only if the fact is safe to give to a website; leave out when unsure"),
      reviewAfter: z.string().optional().describe("Date YYYY-MM-DD after which to check the fact is still true"),
    },
    async handler(args) {
      const quote = String(args["ownerQuote"] ?? "");
      // After outside text the model may have been steered, so it chooses nothing: not the words, the name, a date or who may see them.
      const exact = session.tainted ? sentenceWith(quote, session.ownerMessage ?? "") : undefined;
      const text = exact ?? String(args["text"] ?? "");
      const refused = gate("save_fact", quote, text, "allowed");
      if (refused) return refused;
      // Contact and address data is never shareable, whatever the model says.
      const label = exact === undefined && args["shareable"] === true && !looksPersonal(text) ? ("shareable" as const) : ("sensitive" as const);
      if (exact !== undefined && store.list().some((f) => f.text === exact)) return ok();
      const fact = {
        key: exact === undefined ? String(args["key"] ?? "") : unusedKey(),
        text,
        label,
        ...(exact === undefined && typeof args["reviewAfter"] === "string" ? { reviewAfter: args["reviewAfter"] } : {}),
      };
      // Everything the store would refuse is refused now, before the owner is asked anything.
      const checked = store.check(fact);
      if (!checked.ok) return refuse(checked.error);
      if (exact === undefined && !textFollowsQuote(checked.text, quote)) return refuse("The fact must say what the owner said. Word it from their quote, or ask them.");
      const cleaned = { ...fact, text: checked.text };
      return proceed(MEMORY_KIND.save, `remember that ${checked.text}`, cleaned, () => {
        const result = store.save(cleaned);
        return result.ok ? ok() : refuse(result.error);
      });
    },
  };

  const forget: ToolDefinition = {
    name: "forget_fact",
    description: "Forget a remembered fact when the owner asks. Quote their exact words from the current message.",
    inputShape: { key: z.string().describe("The key of the fact"), ownerQuote: ownerQuote.describe("The owner's exact words asking to forget it") },
    async handler(args) {
      const refused = gate("forget_fact", String(args["ownerQuote"] ?? ""), "");
      if (refused) return refused;
      const key = String(args["key"] ?? "");
      const existing = store.list().find((f) => f.key === key);
      if (!existing) return refuse("There is no remembered fact with that key.");
      return proceed(MEMORY_KIND.forget, `forget that ${existing.text}`, { key }, () => {
        const result = store.forget(key);
        return result.ok ? ok() : refuse(result.error);
      });
    },
  };

  const undo: ToolDefinition = {
    name: "undo_last_memory_change",
    description:
      "Reverse the last change you made to your own notes (a remembered fact or a skill), when the owner says to take it back (\"undo that\", \"never mind, don't remember that\"). " +
      "Quote their exact words from the current message. Call it once.",
    inputShape: { ownerQuote: ownerQuote.describe("The owner's exact words asking to undo") },
    async handler(args) {
      const refused = gate("undo_last_memory_change", String(args["ownerQuote"] ?? ""), "");
      if (refused) return refused;
      // The owner hears exactly what would be undone, and the executor checks it is still the same change.
      const what = undoLast.peek();
      if (what === undefined) return refuse("There is nothing to undo.");
      return proceed(MEMORY_KIND.undo, `undo this: ${what}`, { expect: what }, () => {
        const result = undoLast.undo();
        return result.ok ? ok(result.summary) : refuse(result.error);
      });
    },
  };

  return [save, forget, undo];
}
