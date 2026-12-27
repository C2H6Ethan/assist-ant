import { z } from "zod";
import type { AuditLog } from "../audit/log.ts";
import type { Proposer, Where } from "../confirm/proposer.ts";
import type { FactStore } from "../memory/facts.ts";
import { looksPersonal } from "../memory/provenance.ts";
import { looksLikeSecret } from "../secrets/guard.ts";
import { squash } from "../text/squash.ts";
import { WEB_KIND } from "../web/kinds.ts";
import type { Ways } from "../notify/ways.ts";
import { chosenWay } from "./way-tools.ts";
import type { WebTaskQueue } from "../web/queue.ts";
import { ok, recordOrRefuse, refuse, WAITING } from "./tool-output.ts";
import type { Session, ToolDefinition } from "./tools.ts";

interface WebToolDeps {
  queue: WebTaskQueue;
  ways: Pick<Ways, "list" | "usual">;
  facts: FactStore;
  session: Session;
  audit: AuditLog;
  proposer: Proposer;
  origin(): Where;
  /** False when no safe browser is set up (not configured, or the browser self-test has not passed). Asked on every call. */
  enabled(): boolean;
  /** True while a change waits for the owner. No web task may start then: its answer could be read as a reply to that change. */
  waiting(): boolean;
}

const MAX_INSTRUCTION = 1000;
/** A confirmation must read out everything that is shared, so a sensitive instruction has to stay short enough to say. */
const MAX_SENSITIVE_INSTRUCTION = 300;

/** Lowercase words and numbers, with accents and the German sharp s folded away, so "Zürich" and "Zurich" compare equal. */
const wordsOf = (text: string): string[] => text.normalize("NFKC").toLowerCase().replace(/ß/g, "ss").normalize("NFD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];

/** True when `needle` appears in `haystack` as consecutive words. */
function hasRun(haystack: string[], needle: string[]): boolean {
  return needle.length > 0 && haystack.some((_, i) => needle.every((w, j) => haystack[i + j] === w));
}

/**
 * True when the instruction holds a saved sensitive fact or looks like personal data. A fact counts when all of its words
 * appear in a row, or when two neighbouring words of it appear in a row and either one has a digit (a street with its house number)
 * or both are long words (a school name, a person and a place). A city or a street name on its own does not count. This is a best-effort check; the model is also told never to include these details.
 */
export function holdsPersonalData(instruction: string, facts: FactStore): boolean {
  if (looksPersonal(instruction)) return true;
  const said = wordsOf(instruction);
  return facts
    .list()
    .filter((f) => f.label === "sensitive")
    .some((f) => {
      const words = wordsOf(f.text);
      if (hasRun(said, words)) return true;
      return words.slice(0, -1).some((w, i) => {
        const next = words[i + 1]!;
        const distinctive = /\d/.test(w) || /\d/.test(next) || (w.length >= 4 && next.length >= 4);
        return distinctive && hasRun(said, [w, next]);
      });
    });
}

/** `start_web_task`. It only leaves an instruction for the core; the web agent runs after this reply, in its own conversation (design: web tasks). */
export function createWebTools({ queue, ways, facts, session, audit, proposer, origin, enabled, waiting }: WebToolDeps): ToolDefinition[] {
  const start: ToolDefinition = {
    name: "start_web_task",
    description:
      "Look something up on the open web with a separate browsing agent, for example finding restaurants, reading a menu or comparing prices. " +
      "Write one complete, self-contained instruction: the browsing agent sees nothing else, not this conversation and not the owner's facts. " +
      "The exception is followUp: true, for a question about an earlier web answer (\"which of those is best?\"): it then also gets what it was asked and answered before, so pass the owner's question on. " +
      "Include only what the task needs, such as an area or postcode, never a street address, phone number or e-mail unless the owner asked for it (the owner is asked first). " +
      "With send: true the program also sends the answer to the owner's phone or chat app when it arrives. To send one they already got, make it a follow-up with send: true. " +
      "The answer goes straight to the owner after your reply. You will not see it. Tell the owner you are looking it up, in one short sentence.",
    inputShape: {
      instruction: z.string().describe("What to find out, in full"),
      followUp: z.boolean().optional().describe("true when the question is about an earlier web answer of this conversation"),
      send: z.boolean().optional().describe("true when the owner wants the answer sent to their phone or chat app"),
      via: z.string().optional().describe("With send: the id of the way; leave out when the owner named none"),
    },
    async handler(args) {
      if (!enabled()) return refuse("Web tasks are off. The owner can see why on the Dashboard.");
      if (waiting()) return refuse("A change is waiting for the owner. Do not start a web task now; the owner can ask again afterwards.");
      if (session.tainted) return refuse("This conversation has read text from outside, so no web task can start now. Ask the owner to say it again after /new (spoken: 'new chat').");
      const instruction = squash(String(args["instruction"] ?? ""));
      const followUp = args["followUp"] === true;
      const way = args["send"] === true ? chosenWay(ways, args["via"]) : undefined;
      if (way && "problem" in way) return refuse(way.problem);
      const task = { instruction, followUp, ...(way ? { sendVia: way.id } : {}) };
      if (instruction === "") return refuse("The instruction is empty.");
      if (instruction.length > MAX_INSTRUCTION) return refuse(`The instruction is too long (over ${MAX_INSTRUCTION} characters). Make it shorter.`);
      if (looksLikeSecret(instruction)) return refuse("The instruction looks like it holds a password or key. Never put those in.");
      const refused = recordOrRefuse(audit, { kind: "tool_call", tool: "start_web_task", detail: { length: instruction.length } }, "The audit log cannot be written, so nothing was done.");
      if (refused) return refused;

      if (holdsPersonalData(instruction, facts)) {
        if (instruction.length > MAX_SENSITIVE_INSTRUCTION) return refuse("The instruction holds personal details and is too long to read out. Use fewer words.");
        const result = proposer.propose({
          kind: WEB_KIND.share,
          params: task,
          summary: `give the web agent this instruction, which includes personal details, and any site it visits may see them: "${instruction}"`,
          baseTier: 2,
          phraseKind: "share",
          tainted: session.tainted,
          ...origin(),
        });
        return result.ok ? ok(WAITING) : refuse(result.error);
      }
      const queued = queue.add(task);
      return queued.ok ? ok("The web task will start after your reply. Tell the owner you are looking it up. Do not wait for the result.") : refuse(queued.error);
    },
  };
  return [start];
}
