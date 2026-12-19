import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import type { Manifest } from "../connectors/manifest.ts";
import type { Drafts } from "../connectors/drafts.ts";
import { quoteIsFromOwner } from "./owner-quote.ts";
import { ok, recordOrRefuse, refuse } from "./tool-output.ts";
import type { Session, ToolDefinition } from "./tools.ts";

/** The manifest format, as the model needs to know it. The code checks everything again. */
const FORMAT = `The manifest is one JSON object:
{"id":"lowercase_id","version":1,"title":"Name","name":"Name","summary":"One plain sentence.","keyHelp":"Where the owner finds the key.",
"secrets":["token"],"auth":{"type":"bearer","secret":"token"},
"reads":[{"id":"list_things","description":"...","method":"GET","path":"/api/things/{id}","params":{"id":{"type":"integer","in":"path","required":true}},"keep":["items[].name"],"untrusted":[]}],
"writes":[{"id":"add_thing","description":"...","method":"POST","path":"/api/things","params":{"name":{"type":"string","in":"body","required":true}},"confirmationText":"add the thing {name}","risk":2,"phraseKind":"generic"}]}
auth is {"type":"none"} with "secrets":[], {"type":"bearer","secret":s} or {"type":"header","name":"X-Api-Key","secret":s}. Param types: integer, string, boolean; in: path, query, body (writes only).
keep lists the response fields you need, "[]" walks a list. A DELETE also needs "destructive":true. Every parameter of a write must appear in its confirmationText. Every read is tried when the owner turns it on. Give each read that needs values an "example" with harmless ones, such as "example":{"id":1}.`;

export interface DraftToolDeps {
  drafts: Drafts;
  session: Session;
  audit: Pick<AuditLog, "record">;
  /** Tries the look-ups of a public service that needs no key; returns what failed. */
  tryOut?: (manifest: Manifest, address: string) => Promise<string[]>;
}

/** `draft_connector`: the assistant writes a description of an app or web service at the owner's request. It turns nothing on. */
/** Only a name that looks public: nothing is sent to a home address before the owner has seen it. The request itself checks the resolved addresses again. */
const looksPublic = (address: string): boolean => {
  const url = URL.parse(address);
  return url?.protocol === "https:" && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) && !/\.(local|lan|home|internal|arpa)$/i.test(url.hostname);
};

export function createDraftTool({ drafts, session, audit, tryOut }: DraftToolDeps): ToolDefinition {
  return {
    name: "draft_connector",
    description:
      "Draft a connector for an app or web service with an HTTP JSON API that the owner asked you to connect. " +
      "It only saves a draft: the owner checks it on the Dashboard, enters the key there and turns it on. Never ask for a key in chat. " +
      "Write only what you know about that API; if you do not know it, or do not know its address, say so or ask.\n" +
      FORMAT,
    inputShape: {
      address: z.string().describe("Where it runs, such as http://192.168.1.20:9000 or https://api.example.com. Do not guess a home address"),
      manifest: z.string().describe("The connector manifest as JSON"),
      ownerQuote: z.string().describe("The owner's exact words from their current message asking to connect it"),
    },
    async handler(args) {
      if (session.tainted) return refuse("This conversation has read text from outside, so no connector can be drafted now. Ask the owner to say it again after /new.");
      if (!quoteIsFromOwner(String(args["ownerQuote"] ?? ""), session.ownerMessage)) return refuse("ownerQuote must be the owner's own words, copied from the message they just sent.");
      let manifest: unknown;
      try {
        manifest = JSON.parse(String(args["manifest"] ?? ""));
      } catch {
        return refuse("manifest is not valid JSON.");
      }
      const stopped = recordOrRefuse(audit as AuditLog, { kind: "tool_call", tool: "draft_connector" }, "The audit log cannot be written, so nothing was done.");
      if (stopped) return stopped;
      const saved = drafts.save(manifest, String(args["address"] ?? "").trim());
      if (!saved.ok) return refuse(`The draft was not saved: ${saved.errors.slice(0, 8).join("; ")}`);
      const draft = drafts.list().find((d) => d.manifest.id === saved.id)!;
      const failed = tryOut && draft.manifest.auth.type === "none" && looksPublic(draft.baseUrl) ? await tryOut(draft.manifest, draft.baseUrl) : [];
      if (failed.length) return ok(`Draft saved, but these look-ups failed when tried: ${failed.join("; ")}. Fix them and call draft_connector again.`);
      return ok("Draft saved. Tell the owner to open Connectors, then Add a connector, on the Dashboard to check it and turn it on. It starts read only.");
    },
  };
}
