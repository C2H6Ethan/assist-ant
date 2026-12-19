import type { Confirmation } from "../../confirm/confirmation.ts";
import { page, queryValue, redirect } from "../http.ts";
import { needsYourOkPage } from "../pages/needs-your-ok.ts";
import type { Views } from "../snapshots.ts";
import { STRICT_OFF_KIND } from "../../confirm/dashboard-changes.ts";
import type { StrictMode } from "../../settings/strict-mode.ts";
import { proposeOnDashboard } from "./propose.ts";
import type { Context, Handler, Record, Routes } from "./context.ts";

export interface ApprovalDeps {
  actions: Pick<Confirmation, "approveOnDashboard" | "denyOnDashboard">;
  views: Pick<Views, "waiting">;
  now: () => number;
  record: Record;
  /** The name of an app that really is on, or undefined. */
  nameIfOn: (id: string) => string | undefined;
  strict: StrictMode;
  propose: Confirmation["propose"];
}

/** The page that shows the one waiting change with the two buttons that answer it by id, and the strict mode switch. */
export function approvalRoutes(deps: ApprovalDeps): Routes {
  const { record } = deps;
  const { strict } = deps;
  const show = (ctx: Context, strictProblem?: string, status = 200) => {
    const app = queryValue(ctx.req, "on");
    return page(status, needsYourOkPage({ waiting: deps.views.waiting(), result: queryValue(ctx.req, "result"), turnedOn: app === undefined ? undefined : deps.nameIfOn(app), strictMode: strict.isOn(), strictProblem }, deps.now(), ctx.chrome!));
  };
  const showNeedsYourOk: Handler = (ctx) => show(ctx);
  const strictOn: Handler = () => {
    if (!strict.isOn()) {
      strict.set(true);
      record("strict_mode_on", "ok");
    }
    return redirect("/needs-your-ok");
  };
  const strictOff: Handler = (ctx) => {
    if (!strict.isOn()) return redirect("/needs-your-ok");
    const result = proposeOnDashboard(deps.propose, { kind: STRICT_OFF_KIND, summary: "turn off strict mode, so changes that ask for a phrase can be confirmed by voice or in chat again" });
    if (!result.ok) return show(ctx, result.text, 409);
    record("propose_strict_off", "ok");
    return redirect("/needs-your-ok");
  };
  const decide = (verb: "approve" | "deny"): Handler => async (ctx) => {
    const id = ctx.form["id"] ?? "";
    const asked = deps.views.waiting(); // read before answering: afterwards it is gone
    const outcome = await (verb === "approve" ? deps.actions.approveOnDashboard(id) : deps.actions.denyOnDashboard(id));
    // The action's own result is audited by the core; this line says who asked and whether anything was waiting. A log that cannot be written must not hide a change that already happened.
    try {
      record(`${verb}_action`, !outcome.handled ? "nothing_waiting" : outcome.failed ? "failed" : "ok", { id });
    } catch {
      // see above
    }
    const word = !outcome.handled ? "gone" : verb === "deny" ? "denied" : outcome.failed ? "failed" : "approved";
    const turnedOn = word === "approved" && asked?.id === id ? asked.turnsOn : undefined;
    return redirect(`/needs-your-ok?result=${word}${turnedOn ? `&on=${encodeURIComponent(turnedOn)}` : ""}`);
  };

  return { "GET /needs-your-ok": showNeedsYourOk, "POST /needs-your-ok/approve": decide("approve"), "POST /needs-your-ok/deny": decide("deny"), "POST /needs-your-ok/strict-on": strictOn, "POST /needs-your-ok/strict-off": strictOff };
}
