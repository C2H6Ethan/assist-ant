import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import type { Manifest } from "../connectors/manifest.ts";
import { NEW_VERSION_KIND } from "../confirm/dashboard-changes.ts";
import type { Proposer, Where } from "../confirm/proposer.ts";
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
  /** For a new version of a connector that is already on. */
  repair?: {
    isOn: (id: string) => boolean;
    /** Tries the look-ups with the saved key; returns what failed. */
    tryOut: (id: string) => Promise<string[]>;
    proposer: Proposer;
    /** The list of operations changed. */
    onChange?: () => void;
    origin: () => Where;
  };
}

const parsed = (text: unknown): unknown => {
  try {
    return JSON.parse(String(text ?? ""));
  } catch {
    return undefined;
  }
};

/** Only a name that looks public: nothing is sent to a home address before the owner has seen it. The request itself checks the resolved addresses again. */
const looksPublic = (address: string): boolean => {
  const url = URL.parse(address);
  return url?.protocol === "https:" && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) && !/\.(local|lan|home|internal|arpa)$/i.test(url.hostname);
};

/** `show_connector`: the current text of a drafted connector, so it can be repaired. */
export function createShowConnectorTool({ drafts }: { drafts: Drafts }): ToolDefinition {
  return {
    name: "show_connector",
    description: "Show the manifest of a connector that was drafted, to repair it with draft_connector.",
    inputShape: { id: z.string() },
    async handler(args) {
      const draft = drafts.list().find((d) => d.manifest.id === String(args["id"] ?? ""));
      return draft ? ok(JSON.stringify({ address: draft.baseUrl, manifest: draft.manifest })) : refuse("That connector was not drafted, so it cannot be shown or repaired.");
    },
  };
}

/** `draft_connector`: the assistant writes a description of an app or web service at the owner's request. It turns nothing on. */
export function createDraftTool({ drafts, session, audit, tryOut, repair }: DraftToolDeps): ToolDefinition {
  /** A connector that is on keeps its address. Code decides whether the new version applies or waits for the owner. */
  const repaired = async (manifest: unknown, how: NonNullable<DraftToolDeps["repair"]>) => {
    const result = drafts.repair(manifest, { ask: session.tainted });
    if (!result.ok) return refuse(`The repair was not saved: ${result.errors.slice(0, 8).join("; ")}`);
    const name = drafts.list().find((d) => d.manifest.id === result.id)!.manifest.title;
    if (!result.applied) {
      const waiting = how.proposer.propose({ kind: NEW_VERSION_KIND, params: { manifest, base: result.base }, summary: `use a new version of the ${name} connector: ${result.changes}`, baseTier: 3, tainted: session.tainted, ...how.origin() });
      return waiting.ok ? ok("This needs the owner's approval on the Needs your OK page of the Dashboard. Say so, then stop.") : refuse(waiting.error);
    }
    how.onChange?.();
    session.notices.push(`I repaired how I look things up in ${name}.`);
    const failed = await how.tryOut(result.id);
    return ok(failed.length ? `Repair saved, but these look-ups still fail: ${failed.join("; ")}.` : "Repair saved and every look-up works. Carry on with what the owner asked, using connector_read.");
  };

  return {
    name: "draft_connector",
    description:
      "Draft a connector for an app or web service with an HTTP JSON API that the owner asked you to connect. " +
      "It only saves a draft: the owner checks it on the Dashboard, enters the key there and turns it on. Never ask for a key in chat. " +
      "Write only what you know about that API; if you do not know it, say so. For a public service you may fill in its address; for something in the owner's home, ask for it. " +
      "If a connector you drafted gives errors, repair it: read it with show_connector and send the whole corrected manifest here, keeping its id (the address stays).\n" +
      FORMAT,
    inputShape: {
      address: z.string().describe("Where it runs, such as http://192.168.1.20:9000 or https://api.example.com. Do not guess a home address"),
      manifest: z.string().describe("The connector manifest as JSON"),
      ownerQuote: z.string().describe("The owner's exact words from their current message asking to connect it"),
    },
    async handler(args) {
      const repairing = (json: unknown) => {
        const id = (json as { id?: unknown } | null)?.id;
        return repair !== undefined && typeof id === "string" && repair.isOn(id);
      };
      if (session.tainted && !repairing(parsed(args["manifest"]))) return refuse("This conversation has read text from outside, so no connector can be drafted now. Ask the owner to say it again after /new.");
      if (!quoteIsFromOwner(String(args["ownerQuote"] ?? ""), session.ownerMessage)) return refuse("ownerQuote must be the owner's own words, copied from the message they just sent.");
      const manifest = parsed(args["manifest"]);
      if (manifest === undefined) return refuse("manifest is not valid JSON.");
      const stopped = recordOrRefuse(audit as AuditLog, { kind: "tool_call", tool: "draft_connector" }, "The audit log cannot be written, so nothing was done.");
      if (stopped) return stopped;
      if (repairing(manifest)) return repaired(manifest, repair!);
      const saved = drafts.save(manifest, String(args["address"] ?? "").trim());
      if (!saved.ok) return refuse(`The draft was not saved: ${saved.errors.slice(0, 8).join("; ")}`);
      const draft = drafts.list().find((d) => d.manifest.id === saved.id)!;
      const failed = tryOut && draft.manifest.auth.type === "none" && looksPublic(draft.baseUrl) ? await tryOut(draft.manifest, draft.baseUrl) : [];
      if (failed.length) return ok(`Draft saved, but these look-ups failed when tried: ${failed.join("; ")}. Fix them and call draft_connector again.`);
      return ok("Draft saved. Tell the owner to open Connectors, then Add a connector, on the Dashboard to check it and turn it on. Once on, anything that changes something is confirmed every time.");
    },
  };
}
