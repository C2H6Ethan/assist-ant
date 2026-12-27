import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import type { Ways } from "../notify/ways.ts";
import { looksLikeSecret } from "../secrets/guard.ts";
import { quoteIsFromOwner } from "./owner-quote.ts";
import { ok, recordOrRefuse, refuse } from "./tool-output.ts";
import { REPAIR_HINT, type Session, type ToolDefinition, type ToolOutput } from "./tools.ts";

/** "Discord (discord), Chat (chat)": the ways as the model names them. */
export const wayNames = (ways: Pick<Ways, "list">): string => ways.list().map((w) => `${w.name} (${w.id})`).join(", ");

/** The way a tool call means, or why there is none. With several and no choice, the owner is asked. */
export function chosenWay(ways: Pick<Ways, "list" | "usual">, via: unknown): { id: string; name: string } | { problem: string } {
  const all = ways.list();
  if (all.length === 0) return { problem: "Nothing is connected that can reach the owner outside the Dashboard. Offer to connect a messaging app they use." };
  const wanted = typeof via === "string" && via !== "" ? via : (ways.usual() ?? (all.length === 1 ? all[0]!.id : undefined));
  if (wanted === undefined) return { problem: `Ask the owner which one to use: ${wayNames(ways)}. Then call again with via.` };
  return all.find((w) => w.id === wanted) ?? { problem: `There is no such way. There are: ${wayNames(ways)}.` };
}

/** `send_message` and `set_usual_way`. A message only ever goes to the owner's own destination, so it is not confirmed again. */
export function createWayTools({ ways, session, audit, repairable }: { ways: Ways; session: Session; audit: AuditLog; repairable?: (connector: string) => boolean }): ToolDefinition[] {
  const ownerQuote = z.string().describe("The owner's exact words from their current message asking for it");
  const gate = (tool: string, quote: unknown): ToolOutput | undefined => {
    if (!quoteIsFromOwner(String(quote ?? ""), session.ownerMessage)) return refuse("ownerQuote must be the owner's own words, copied from the message they just sent.");
    return recordOrRefuse(audit, { kind: "tool_call", tool }, "The audit log cannot be written, so nothing was done.");
  };

  const send: ToolDefinition = {
    name: "send_message",
    description: "Send the owner a message on their phone or chat app, when they ask you to. It can only go to them.",
    inputShape: { text: z.string(), via: z.string().optional().describe("The id of the way; leave out when the owner named none"), ownerQuote },
    async handler(args) {
      const text = String(args["text"] ?? "").trim();
      if (!text) return refuse("There is no text to send.");
      if (looksLikeSecret(text)) return refuse("That looks like a password or key, so it is not sent.");
      const refused = gate("send_message", args["ownerQuote"]);
      if (refused) return refused;
      const way = chosenWay(ways, args["via"]);
      if ("problem" in way) return refuse(way.problem);
      const sent = await ways.send(text, { via: way.id, outside: session.tainted });
      const failed = sent.failed;
      const why = failed ? ` ${failed.id} did not work: ${failed.error}.${repairable?.(failed.id) ? ` ${REPAIR_HINT}` : ""}` : "";
      return sent.ok ? ok(`Sent with ${sent.name}.${why}`) : refuse(`Not sent: ${sent.error}.${why}`);
    },
  };

  const usual: ToolDefinition = {
    name: "set_usual_way",
    description: "Remember which way to reach the owner, when they say to always use one.",
    inputShape: { via: z.string(), ownerQuote },
    async handler(args) {
      if (session.tainted) return refuse("This conversation has read text from outside, so this cannot be changed now. Ask the owner to say it again after /new (spoken: 'new chat').");
      const refused = gate("set_usual_way", args["ownerQuote"]);
      if (refused) return refused;
      const way = chosenWay(ways, args["via"]);
      if ("problem" in way) return refuse(way.problem);
      ways.setUsual(way.id);
      return ok(`${way.name} is the usual way now.`);
    },
  };

  return [send, usual];
}
