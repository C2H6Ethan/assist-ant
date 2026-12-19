import { PHRASES } from "../confirm/phrases.ts";
import type { Manifest } from "./manifest.ts";

export interface Ability {
  text: string;
  how: string;
  /** More words under the line, for the reads. */
  detail?: string;
}

/**
 * What an app may do once it is on, written from the manifest by code so the owner sees what the manifest really says.
 * All reads are one line; every change is its own line with the way it is confirmed.
 */
export function abilitiesOf(manifest: Manifest): Ability[] {
  const reads: Ability = { text: "Look things up", how: "Without asking.", detail: `${manifest.reads.map((r) => r.description.replace(/\.$/, "")).join("; ")}.` };
  const writes = manifest.writes.map((w): Ability => {
    if (w.sends !== undefined) return { text: w.description, how: "Without asking. It can only reach the destination you enter." };
    const strict = w.risk === 2 || w.destructive === true;
    const phrase = PHRASES[w.phraseKind ?? "generic"];
    return { text: w.description, how: strict ? `Only after you say a set phrase, such as “${phrase}”.` : "Only after you say yes." };
  });
  return [reads, ...writes];
}
