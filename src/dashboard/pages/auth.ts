import { authPage, field, postForm } from "../html.ts";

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
<p class="footnote">Keep the password somewhere safe. If you forget it, the person who installed AssistAnt can reset it (install guide, “Reset the password”).</p>`,
  );

export const loginPage = ({ username = "", error, stay = true, loggedOut = false }: { username?: string; error?: string; stay?: boolean; loggedOut?: boolean } = {}): string =>
  authPage(
    "Log in",
    `<h1>Log in</h1>
<p class="intro">Log in to the AssistAnt Dashboard.</p>
${loggedOut ? `<div class="notice" role="status"><p class="t">You are logged out</p><p>The assistant keeps working. You only need to log in to change the setup.</p></div>` : ""}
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
<p class="footnote">Forgot your password? The person who installed AssistAnt can reset it (install guide, “Reset the password”).</p>`,
  );
