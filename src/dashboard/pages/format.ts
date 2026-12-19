import type { Knowledge } from "../overview.ts";

export const LIST_LIMIT = 10;
export const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const dayLabel = (day: string): string => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
export const WATCH_STATE: Record<Knowledge["watches"][number]["state"], string> = { unknown: "Not checked yet", met: "Ready", not_met: "Waiting", broken: "Stopped working" };
export const every = (minutes: number): string => (minutes % 60 === 0 ? (minutes === 60 ? "Checks every hour." : `Checks every ${minutes / 60} hours.`) : `Checks every ${minutes} minutes.`);

export function whenLabel(at: number, now: number, timeZone: string): string {
  const day = (ms: number): string => new Date(ms).toLocaleDateString("sv", { timeZone });
  const time = new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
  if (day(at) === day(now)) return `Today ${time}`;
  if (day(at) === day(now - 86_400_000)) return `Yesterday ${time}`;
  return `${new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone })}, ${time}`;
}
