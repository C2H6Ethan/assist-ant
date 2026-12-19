import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import { parseManifest, type Manifest } from "../connectors/manifest.ts";
import { NEW_VERSION_KIND } from "../confirm/dashboard-changes.ts";
import type { Proposer, Where } from "../confirm/proposer.ts";
import type { Drafts } from "../connectors/drafts.ts";
import { MANIFEST_FORMAT } from "./manifest-format.ts";
import type { ManifestWriter } from "./manifest-writer.ts";
import { quoteIsFromOwner } from "./owner-quote.ts";
import { REVIEW_STEP, setUpStep } from "./next-steps.ts";
import { ok, recordOrRefuse, refuse } from "./tool-output.ts";
import type { Session, ToolDefinition } from "./tools.ts";

export interface DraftToolDeps {
  drafts: Drafts;
  session: Session;
  audit: Pick<AuditLog, "record">;
  /** Tries the look-ups of a public service that needs no key; returns what failed. */
  tryOut?: (manifest: Manifest, address: string) => Promise<string[]>;
  /** Writes a manifest from the service's documentation, when the model leaves it out. */
  write?: ManifestWriter;
  /** Keeps what the writer learned from the documentation about calling the service. */
  learned?: (id: string, tips: string) => Promise<void>;
  /** True when a text holds something personal, which may not go into a web search. */
  holdsPersonalData?: (text: string) => boolean;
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

/** What leaves for a web search: the example values and filters the assistant chose stay here. */
const withoutExamples = (manifest: Manifest): unknown => ({ ...manifest, reads: manifest.reads.map((r) => ({ ...r, example: undefined, filter: undefined })) });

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
export function createDraftTool({ drafts, session, audit, tryOut, repair, write, learned, holdsPersonalData }: DraftToolDeps): ToolDefinition {
  /** The tips travel beside the manifest; they are no part of it. */
  const apart = (given: unknown): { manifest: unknown; tips: string } => {
    if (!given || typeof given !== "object" || !("tips" in given)) return { manifest: given, tips: "" };
    const { tips, ...manifest } = given as Record<string, unknown>;
    return { manifest, tips: Array.isArray(tips) ? tips.filter((t) => typeof t === "string").join("\n") : "" };
  };
  const keep = async (id: string, tips: string): Promise<void> => {
    try {
      if (tips) await learned?.(id, tips);
    } catch {
      // Tips are a help; the connector is saved without them.
    }
  };
  const current = (id: string) => drafts.list().find((d) => d.manifest.id === id)?.manifest;
  const fromDocs = async (args: Record<string, unknown>): Promise<{ manifest: unknown } | { refusal: string }> => {
    const [service, need, id] = ["service", "need", "id"].map((key) => String(args[key] ?? "").trim()) as [string, string, string];
    if (!write || !service || !need) return { refusal: "Give a manifest, or the service and what is needed so it can be written from the documentation." };
    if (holdsPersonalData?.(`${service} ${need}`)) return { refusal: "service and need are searched on the web, so they may not hold anything personal. Say them without it." };
    const existing = id ? current(id) : undefined;
    let manifest = await write({ service, need, ...(existing ? { current: withoutExamples(existing), problem: need } : {}) });
    // The helper corrects its own mistakes: otherwise the chat model, a weaker one, writes the whole thing again.
    const check = manifest === undefined ? undefined : parseManifest(apart(manifest).manifest);
    if (check && !check.ok) manifest = (await write({ service, need, current: apart(manifest).manifest, problem: check.errors.slice(0, 8).join("; ") })) ?? manifest;
    if (manifest === undefined) return { refusal: "The documentation could not be turned into a connector. Say so." };
    return id && (manifest as { id?: unknown } | null)?.id !== id ? { refusal: "What came back is not a new version of that connector. Say so." } : { manifest };
  };
  /** A connector that is on keeps its address. Code decides whether the new version applies or waits for the owner. */
  const repaired = async (manifest: unknown, how: NonNullable<DraftToolDeps["repair"]>, tips: string) => {
    const result = drafts.repair(manifest, { ask: session.tainted });
    if (!result.ok) return refuse(`The repair was not saved: ${result.errors.slice(0, 8).join("; ")}`);
    const name = drafts.list().find((d) => d.manifest.id === result.id)!.manifest.title;
    if (!result.applied) {
      const waiting = how.proposer.propose({ kind: NEW_VERSION_KIND, params: { manifest, base: result.base }, summary: `use a new version of the ${name} connector: ${result.changes}`, baseTier: 3, tainted: session.tainted, ...how.origin() });
      if (waiting.ok) session.steps.add(REVIEW_STEP);
      return waiting.ok ? ok("This needs the owner's approval on the Needs your OK page of the Dashboard. Say so, then stop.") : refuse(waiting.error);
    }
    how.onChange?.();
    await keep(result.id, tips);
    session.notices.push(`I repaired how I look things up in ${name}.`);
    const failed = await how.tryOut(result.id);
    return ok(failed.length ? `Repair saved, but these look-ups still fail: ${failed.join("; ")}.` : "Repair saved and every look-up works. Carry on with what the owner asked, using connector_read.");
  };

  return {
    name: "draft_connector",
    description:
      "Draft a connector for an app or web service with an HTTP JSON API that the owner asked you to connect. " +
      "It only saves a draft: the owner checks it on the Dashboard, enters the key there and turns it on. Never ask for a key in chat. " +
      "Leave manifest out and give service and need: a helper reads the service's documentation and writes it. For a public service you may fill in its address; for something in the owner's home, ask for it. " +
      "If a connector you drafted gives errors, repair it: call this with its id, the service, and as need what you wanted and the error (the address stays). " +
      "If the helper cannot, write the manifest yourself.\n" +
      MANIFEST_FORMAT,
    inputShape: {
      address: z.string().describe("Where it runs, such as http://192.168.1.20:9000 or https://api.example.com. Do not guess a home address"),
      manifest: z.string().optional().describe("The connector manifest as JSON; leave out to have it written from the documentation"),
      service: z.string().optional().describe("The name of the app or web service"),
      need: z.string().optional().describe("What the owner wants from it, and for a repair the error. Nothing personal"),
      id: z.string().optional().describe("For a repair: the id of the connector"),
      ownerQuote: z.string().describe("The owner's exact words from their current message asking to connect it"),
    },
    async handler(args) {
      const own = args["manifest"] === undefined ? undefined : parsed(args["manifest"]);
      if (args["manifest"] !== undefined && own === undefined) return refuse("manifest is not valid JSON.");
      const repairing = (json: unknown) => {
        const id = (json as { id?: unknown } | null)?.id;
        return repair !== undefined && typeof id === "string" && repair.isOn(id);
      };
      if (session.tainted && !repairing(own ?? { id: args["id"] })) return refuse("This conversation has read text from outside, so no connector can be drafted now. Ask the owner to say it again after /new.");
      if (!quoteIsFromOwner(String(args["ownerQuote"] ?? ""), session.ownerMessage)) return refuse("ownerQuote must be the owner's own words, copied from the message they just sent.");
      const stopped = recordOrRefuse(audit as AuditLog, { kind: "tool_call", tool: "draft_connector" }, "The audit log cannot be written, so nothing was done.");
      if (stopped) return stopped;
      let manifest = own;
      if (manifest === undefined) {
        const fromHelper = await fromDocs(args);
        if ("refusal" in fromHelper) return refuse(fromHelper.refusal);
        manifest = fromHelper.manifest;
      }
      const written = apart(manifest);
      manifest = written.manifest;
      if (repairing(manifest)) return repaired(manifest, repair!, written.tips);
      const saved = drafts.save(manifest, String(args["address"] ?? "").trim());
      if (!saved.ok) return refuse(`The draft was not saved: ${saved.errors.slice(0, 8).join("; ")}`);
      await keep(saved.id, written.tips);
      const draft = drafts.list().find((d) => d.manifest.id === saved.id)!;
      const failed = tryOut && draft.manifest.auth.type === "none" && !draft.manifest.asked?.length && looksPublic(draft.baseUrl) ? await tryOut(draft.manifest, draft.baseUrl) : [];
      if (failed.length) return ok(`Draft saved, but these look-ups failed when tried: ${failed.join("; ")}. Fix them and call draft_connector again.`);
      session.steps.add(setUpStep(saved.id, draft.manifest.name ?? draft.manifest.title));
      const sends = draft.manifest.writes.some((w) => w.sends !== undefined);
      const boxes = [...(draft.manifest.asked ?? []).map((a) => a.label), ...(draft.manifest.auth.type === "none" ? [] : ["the key"])];
      const enter = boxes.length ? ` The set-up page there has these boxes, so say no other way to enter them: ${boxes.join(", ")}.` : "";
      return ok(`Draft saved.${enter} Tell the owner in one short sentence, without numbered steps, to check it and turn it on under Connectors, Add a connector (the Dashboard also shows a button for it). ${sends ? "Once on, it sends them messages without asking; any other change is confirmed every time." : "Once on, anything that changes something is confirmed every time."}`);
    },
  };
}
