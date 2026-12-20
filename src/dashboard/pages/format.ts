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

/** "Today", "Yesterday" or "12 days ago", by calendar day in the owner's time zone. */
export function daysAgo(at: number, now: number, timeZone: string): string {
  const day = (ms: number): number => Date.parse(`${new Date(ms).toLocaleDateString("sv", { timeZone })}T00:00:00Z`);
  const days = Math.round((day(now) - day(at)) / 86_400_000);
  return days <= 0 ? "Today" : days === 1 ? "Yesterday" : `${days} days ago`;
}

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return "Less than 1 KB";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

/** "19 December", in the owner's time zone. */
export const dayText = (at: number, timeZone: string): string => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone });
