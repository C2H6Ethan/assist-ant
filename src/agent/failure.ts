export type FailureClass = "usage_limit" | "not_connected" | "other";

/** Sorts a failure text into a class. The text itself is never shown or kept: it could carry a credential. */
export function classifyFailure(text: string | undefined): FailureClass {
  if (!text) return "other";
  if (/usage limit|rate[ _]limit|\b429\b|overloaded|credit balance/i.test(text)) return "usage_limit";
  if (/api key|authenticat|\b401\b|\blogin\b|oauth|not logged in|(invalid|expired|revoked)( bearer)? token|token (is |has )?(invalid|expired|revoked)/i.test(text)) return "not_connected";
  return "other";
}

/** What the owner is told, in plain words, for each class. */
export function failureMessage(kind: FailureClass | string): string {
  if (kind === "usage_limit") return "Your Claude usage limit is reached for now. Try again later; it resets by itself.";
  if (kind === "not_connected") return "I am not connected to Claude. Open the Dashboard, go to Claude and connect your account.";
  return "Something went wrong while answering. Please try again.";
}
