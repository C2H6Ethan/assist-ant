import { appPage, field, postForm, type Chrome } from "../html.ts";
import { notice, pageHead, rowList, section } from "./layout.ts";

export interface AccountView {
  strictMode: boolean;
  /** A word from RESULT_TEXT, set after pressing a button. */
  result?: string | undefined;
  /** Set when a form was refused: the text, and which form it belongs to. */
  problem?: { form: "password" | "strict"; text: string } | undefined;
}

const RESULT_TEXT: Record<string, string> = {};

export function accountPage(view: AccountView, chrome: Chrome): string {
  const passwordProblem = view.problem?.form === "password" ? view.problem.text : undefined;
  const strictProblem = view.problem?.form === "strict" ? notice("error", view.problem.text) : "";
  const done = view.result && Object.hasOwn(RESULT_TEXT, view.result) ? notice("info", RESULT_TEXT[view.result]!) : "";
  const password = postForm(
    "/account/password",
    chrome.csrf,
    [
      field({ name: "old", label: "Old password", type: "password", autocomplete: "current-password" }, "old"),
      field({ name: "new", label: "New password", hint: "At least 12 characters.", type: "password", autocomplete: "new-password", ...(passwordProblem ? { error: passwordProblem } : {}) }, "new"),
      field({ name: "again", label: "Repeat new password", type: "password", autocomplete: "new-password" }, "again"),
    ].join("\n"),
    { label: "Change password" },
  );
  const strict = view.strictMode
    ? postForm("/account/strict-off", chrome.csrf, "", { label: "Turn off", primary: false })
    : postForm("/account/strict-on", chrome.csrf, "", { label: "Turn on" });
  return appPage(
    "Login",
    "/account",
    chrome,
    `${pageHead("Login", "Your Dashboard password, and how careful AssistAnt is with changes.")}
${done}
${section("Change password", "You will be logged out everywhere and log in again with the new password.", password)}
${section("Strict mode", "Normally you confirm changes by voice or in chat. With strict mode on, every change that asks for a phrase also needs a click on the Needs your OK page, so a guest or the TV cannot confirm it.", `${strictProblem}${rowList([
  { label: "Strict mode", state: view.strictMode ? "On" : "Off", hint: view.strictMode ? "Turning it off needs your approval on the Needs your OK page." : "Turning it on takes effect at once." },
])}
${strict}`)}`,
  );
}
