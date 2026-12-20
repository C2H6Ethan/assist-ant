import { appPage, field, postForm, type Chrome } from "../html.ts";
import { pageHead, section } from "./layout.ts";

export function accountPage(passwordProblem: string | undefined, chrome: Chrome): string {
  const password = postForm(
    "/account/password",
    chrome.csrf,
    [
      field({ name: "old", label: "Current password", type: "password", autocomplete: "current-password" }, "old"),
      field({ name: "new", label: "New password", hint: "At least 12 characters.", type: "password", autocomplete: "new-password", ...(passwordProblem ? { error: passwordProblem } : {}) }, "new"),
      field({ name: "again", label: "Repeat new password", type: "password", autocomplete: "new-password" }, "again"),
    ].join("\n"),
    { label: "Change password" },
  );
  return appPage(
    "Password",
    "/account",
    chrome,
    `${pageHead("Password", "The password you log in to this Dashboard with.")}
${section("Change password", "You will be logged out everywhere and log in again with the new password.", password)}`,
  );
}
