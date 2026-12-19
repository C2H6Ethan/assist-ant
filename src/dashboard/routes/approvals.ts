import type { Confirmation } from "../../confirm/confirmation.ts";
import { page, queryValue, redirect } from "../http.ts";
import { needsYourOkPage } from "../pages/needs-your-ok.ts";
import type { Views } from "../snapshots.ts";
import type { Handler, Record, Routes } from "./context.ts";

export interface ApprovalDeps {
  actions: Pick<Confirmation, "approveOnDashboard" | "denyOnDashboard">;
  views: Pick<Views, "waiting">;
  now: () => number;
  record: Record;
  /** The name of an app that really is on, or undefined. */
  nameIfOn: (id: string) => string | undefined;
}

/** The page that shows the one waiting change, and the two buttons that answer it by id. */
export function approvalRoutes(deps: ApprovalDeps): Routes {
  const { record } = deps;
  const showNeedsYourOk: Handler = (ctx) => {
    const app = queryValue(ctx.req, "on");
    return page(200, needsYourOkPage(deps.views.waiting(), queryValue(ctx.req, "result"), deps.now(), ctx.chrome!, app === undefined ? undefined : deps.nameIfOn(app)));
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

  return { "GET /needs-your-ok": showNeedsYourOk, "POST /needs-your-ok/approve": decide("approve"), "POST /needs-your-ok/deny": decide("deny") };
}
