export type FailureClass = "usage_limit" | "account" | "busy" | "not_connected" | "too_big" | "other";

/** What is known about a failed run. The codes come from Claude; the text is only a last resort. */
export interface FailureSignals {
  /** The error code on the model's answer, such as "rate_limit". */
  code?: string | undefined;
  /** The HTTP status Claude answered with. */
  status?: number | null | undefined;
  /** How the run ended, such as "error_max_turns". */
  subtype?: string | undefined;
  text?: string | undefined;
}

const BY_CODE: Record<string, FailureClass> = {
  rate_limit: "usage_limit",
  billing_error: "account",
  account_on_hold: "account",
  verification_required: "account",
  overloaded: "busy",
  server_error: "busy",
  authentication_failed: "not_connected",
  oauth_org_not_allowed: "not_connected",
};
const BY_STATUS: Record<number, FailureClass> = { 401: "not_connected", 402: "account", 429: "usage_limit", 500: "busy", 529: "busy" };

/** Sorts a failure into a class. The text is never shown or kept: it could carry a credential. */
export function classifyFailure(failure: FailureSignals | string | undefined): FailureClass {
  const { code, status, subtype, text } = typeof failure === "string" ? { text: failure } as FailureSignals : (failure ?? {});
  if (subtype === "error_max_turns" || subtype === "error_max_budget_usd") return "too_big";
  const known = (code && BY_CODE[code]) || (status && BY_STATUS[status]);
  if (known) return known;
  if (!text) return "other";
  if (/usage limit|hit your .{0,20}limit|rate[ _]limit|\b429\b/i.test(text)) return "usage_limit";
  if (/credit balance/i.test(text)) return "account";
  if (/overloaded|\b529\b/i.test(text)) return "busy";
  if (/api key|authenticat|\b401\b|\blogin\b|oauth|not logged in|(invalid|expired|revoked)( bearer)? token|token (is |has )?(invalid|expired|revoked)/i.test(text)) return "not_connected";
  return "other";
}

const MESSAGES: Record<Exclude<FailureClass, "usage_limit">, string> = {
  account: "Claude refused because of your account: it may be out of credit, or need billing or verification. Check it at claude.ai.",
  busy: "Claude is having trouble right now. Try again in a few minutes.",
  not_connected: "I am not connected to Claude. Open the Dashboard, go to Claude and connect your account.",
  too_big: "That took more steps than I allow for one request. Try asking for a smaller part of it.",
  other: "Something went wrong while answering. Please try again.",
};

export interface ResetTime {
  /** When the limit resets, in seconds since 1970, if Claude said. */
  resetsAt?: number | undefined;
  now: number;
  timeZone: string;
}

/** "at 20:50", or "on Tue 22 Dec at 09:00" when that is another day. */
function when({ resetsAt, now, timeZone }: ResetTime & { resetsAt: number }): string {
  const day = (ms: number) => new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", day: "numeric", month: "short" }).format(ms).replace(",", "");
  const at = `at ${new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit" }).format(resetsAt * 1000)}`;
  return day(resetsAt * 1000) === day(now) ? at : `on ${day(resetsAt * 1000)} ${at}`;
}

/** What the owner is told, in plain words, for each class. */
export function failureMessage(kind: FailureClass | string, reset?: ResetTime): string {
  if (kind === "usage_limit") {
    const resetsAt = reset?.resetsAt;
    return `Your Claude usage limit is reached. ${reset && resetsAt !== undefined ? `It resets ${when({ ...reset, resetsAt })}.` : "Try again later; it resets by itself."}`;
  }
  return Object.hasOwn(MESSAGES, kind) ? MESSAGES[kind as keyof typeof MESSAGES] : MESSAGES.other;
}
