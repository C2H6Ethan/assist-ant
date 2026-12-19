import type { Auth } from "../auth.ts";
import { page, redirect } from "../http.ts";
import { accountPage } from "../pages/account.ts";
import type { Context, Handler, Record, Routes } from "./context.ts";

export interface AccountDeps {
  auth: Auth;
  record: Record;
}

/** The Password page. */
export function accountRoutes(deps: AccountDeps): Routes {
  const { auth, record } = deps;
  const show = (ctx: Context, problem?: string, status = 200) => page(status, accountPage(problem, ctx.chrome!));

  const changePassword: Handler = async (ctx) => {
    const { old = "", new: next = "", again = "" } = ctx.form; // "new" is the form field name
    if (next !== again) return show(ctx, "The two new passwords do not match.", 400);
    const result = await auth.changePassword(old, next);
    if (!result.ok) {
      record("change_password", "refused");
      return show(ctx, result.problem, 400);
    }
    record("change_password", "ok"); // the passwords themselves are never written down
    return redirect("/login");
  };

  return { "GET /account": (ctx) => show(ctx), "POST /account/password": changePassword };
}
