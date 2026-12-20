import type { ActionOrigin } from "../confirm/confirmation.ts";
/** What the Dashboard may show about the running assistant. A snapshot of plain facts; it holds no secrets and no way to change anything. */
export interface Overview {
  connectors: { id: string; title: string; reads: number; changes: number }[];
  /** `configured` is false when no browser is set up at all. */
  web: { configured: boolean; on: boolean; enabled: boolean; problems: string[] };
  requestsToday: { used: number; limit: number };
  knows: { facts: number; skills: number; watches: number };
  /** When the newest backup was made, if there is one (ms since the epoch). */
  backup: { lastAt?: number };
}

/** What the assistant knows and does on its own, for the read-only "What it knows" page. Newest first. */
export interface Knowledge {
  /** `due` means the day to check it is still true has come. */
  facts: { key: string; text: string; savedOn: string; isNew?: boolean; due?: boolean }[];
  skills: { name: string; description: string; origin: "learned" | "authored"; isNew?: boolean }[];
  watches: { name: string; state: "unknown" | "met" | "not_met" | "broken"; everyMinutes: number }[];
  /** A line for each list that is close to its limit. */
  nearlyFull?: { facts?: string; skills?: string };
}

/** What was changed and how many requests were made, for the read-only "History" page. */
export interface History {
  requests: { today: number; limit: number; lastSevenDays: number };
  /** Newest first. `at` is milliseconds since the epoch. */
  changes: { at: number; text: string; how?: string }[];
}

/** The one change that is waiting for the owner's answer, if any. */
export interface Waiting {
  id: string;
  /** Completes "I will ...", written by code from checked data. */
  summary: string;
  /** The app this change turns on, when it is that kind of change. */
  turnsOn?: string;
  /** The assistant's own words about the impact. Shown as the assistant's words, not as a fact. */
  note?: string;
  where: ActionOrigin;
  room?: string;
  /** Milliseconds since the epoch. */
  askedAt: number;
  expiresAt: number;
}
