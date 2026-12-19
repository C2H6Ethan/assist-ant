import { STRICT_OFF_KIND } from "../../confirm/dashboard-changes.ts";
import type { Confirmation } from "../../confirm/confirmation.ts";
import type { StrictMode } from "../../settings/strict-mode.ts";
import type { Auth } from "../auth.ts";
import { page, redirect } from "../http.ts";
import { accountPage } from "../pages/account.ts";
import type { Context, Handler, Record, Routes } from "./context.ts";
import { proposeOnDashboard } from "./propose.ts";

export interface AccountDeps {
  auth: Auth;
  strict: StrictMode;
  propose: Confirmation["propose"];
  record: Record;
}

/** The Login page: change the password, and the strict mode switch. */
export function accountRoutes(deps: AccountDeps): Routes {
  const { auth, strict, record } = deps;
  const show = (ctx: Context, problem?: { form: "password" | "strict"; text: string }, status = 200) =>
    page(status, accountPage({ strictMode: strict.isOn(), problem }, ctx.chrome!));

  const changePassword: Handler = async (ctx) => {
    const { old = "", new: next = "", again = "" } = ctx.form; // "new" is the form field name
    if (next !== again) return show(ctx, { form: "password", text: "The two new passwords do not match." }, 400);
    const result = await auth.changePassword(old, next);
    if (!result.ok) {
      record("change_password", "refused");
      return show(ctx, { form: "password", text: result.problem }, 400);
    }
    record("change_password", "ok"); // the passwords themselves are never written down
    return redirect("/login");
  };

  const turnOn: Handler = () => {
    if (!strict.isOn()) {
      strict.set(true);
      record("strict_mode_on", "ok");
    }
    return redirect("/account");
  };

  const turnOff: Handler = (ctx) => {
    if (!strict.isOn()) return redirect("/account");
    const result = proposeOnDashboard(deps.propose, { kind: STRICT_OFF_KIND, summary: "turn off strict mode, so changes that ask for a phrase can be confirmed by voice or in chat again" });
    if (!result.ok) return show(ctx, { form: "strict", text: result.text }, 409);
    record("propose_strict_off", "ok");
    return redirect("/needs-your-ok");
  };

  return { "GET /account": (ctx) => show(ctx), "POST /account/password": changePassword, "POST /account/strict-on": turnOn, "POST /account/strict-off": turnOff };
}
