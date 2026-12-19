/** What the Dashboard may show about the running assistant. A snapshot of plain facts; it holds no secrets and no way to change anything. */
export interface Overview {
  connectors: { id: string; title: string; reads: number; changes: number }[];
  /** `configured` is false when no browser is set up at all. */
  web: { configured: boolean; enabled: boolean; problems: string[] };
  requestsToday: { used: number; limit: number };
  knows: { facts: number; skills: number; watches: number };
}
