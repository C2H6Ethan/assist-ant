import { authPage, field, postForm } from "../html.ts";
import { notice } from "./layout.ts";

/** On the page itself: nobody goes looking for a guide when they are locked out. */
const resetHelp = `<details class="footnote"><summary>Forgot your password?</summary>
<p>On the computer AssistAnt runs on, in its folder, run this. Then open this page again and create a new login.</p>
<p><code>docker compose exec core node src/cli/reset-login.ts</code></p></details>`;

export interface SetupValues {
  username?: string;
  usernameError?: string;
  passwordError?: string;
  repeatError?: string;
}

export const setupPage = (values: SetupValues = {}): string =>
  authPage(
    "Create your login",
    `<p class="kicker">Step 1 of 3</p>
<h1>Create your login</h1>
<p class="intro">You need it to open the AssistAnt Dashboard, where the assistant is set up. Only someone with this login can change the setup.</p>
${postForm(
  "/setup",
  undefined,
  [
    field({ name: "username", label: "Username", hint: "Any name, for example your first name.", autocomplete: "username", value: values.username ?? "", ...(values.usernameError ? { error: values.usernameError } : {}) }, "username"),
    field({ name: "password", label: "Password", hint: "At least 12 characters.", type: "password", autocomplete: "new-password", ...(values.passwordError ? { error: values.passwordError } : {}) }, "password"),
    field({ name: "password2", label: "Repeat password", type: "password", autocomplete: "new-password", ...(values.repeatError ? { error: values.repeatError } : {}) }, "password2"),
  ].join("\n"),
  { label: "Create login" },
)}
<p class="footnote">Keep the password somewhere safe.</p>
${resetHelp}`,
  );

export const loginPage = ({ username = "", error, stay = true, loggedOut = false }: { username?: string; error?: string; stay?: boolean; loggedOut?: boolean } = {}): string =>
  authPage(
    "Log in",
    `<h1>Log in</h1>
<p class="intro">Log in to the AssistAnt Dashboard.</p>
${loggedOut ? notice("info", "The assistant keeps working. You only need to log in to change the setup.", "You are logged out") : ""}
${postForm(
  "/login",
  undefined,
  [
    field({ name: "username", label: "Username", autocomplete: "username", value: username }, "username"),
    field({ name: "password", label: "Password", type: "password", autocomplete: "current-password", ...(error ? { error } : {}) }, "password"),
    `<label class="check"><input type="checkbox" name="remember"${stay ? " checked" : ""}> Stay logged in on this device</label>`,
  ].join("\n"),
  { label: "Log in" },
)}
${resetHelp}`,
  );
