/** The confirm phrases of ADR 0013. Fixed in code; a connector can pick a kind but cannot invent a phrase. */
export const PHRASES = {
  delete: "delete it",
  update: "update it",
  restart: "restart all",
  share: "share it",
  generic: "do it",
} as const;
export type PhraseKind = keyof typeof PHRASES;
export const phraseKinds = Object.keys(PHRASES) as [PhraseKind, ...PhraseKind[]];
