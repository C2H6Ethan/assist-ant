import { PHRASES } from "../confirm/phrases.ts";
import type { Manifest } from "./manifest.ts";

/** Things a connector does that are confirmed the same way. */
export interface AbilityGroup {
  title: string;
  items: string[];
}

/** A look-up's description also tells the model how to call it; the owner needs only what it is. */
const firstSentence = (text: string): string => text.split(/(?<=[.!?])\s+(?=\p{Lu})/u)[0]!;

/** What a connector may do once it is on, written from the manifest by code so the owner sees what the manifest really says. */
export function abilitiesOf(manifest: Manifest): AbilityGroup[] {
  const strict = (w: Manifest["writes"][number]): boolean => w.risk === 2 || w.destructive === true;
  const changes = manifest.writes.filter((w) => w.sends === undefined);
  const groups: AbilityGroup[] = [
    { title: "Looks up, without asking", items: manifest.reads.map((r) => firstSentence(r.description)) },
    { title: "Sends to you, without asking", items: manifest.writes.filter((w) => w.sends !== undefined).map((w) => w.description) },
    { title: "Changes, after you say yes", items: changes.filter((w) => !strict(w)).map((w) => w.description) },
    { title: "Changes, after you say a set phrase", items: changes.filter(strict).map((w) => `${w.description} (say “${PHRASES[w.phraseKind ?? "generic"]}”)`) },
  ];
  return groups.filter((g) => g.items.length > 0);
}
