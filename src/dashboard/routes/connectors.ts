import type { Confirmation } from "../../confirm/confirmation.ts";
import { CHANGE_ADDRESS_KIND, TURN_ON_KIND } from "../../confirm/dashboard-changes.ts";
import type { CatalogueEntry, InstallStore } from "../../connectors/install-store.ts";
import { addressesOf, type ConnectorSetup } from "../../connectors/setup.ts";
import type { ConnectorNotes } from "../../connectors/notes.ts";
import type { Drafts } from "../../connectors/drafts.ts";
import { destinationWords, requestWords } from "../../connectors/manifest.ts";
import type { SecretStore } from "../../secrets/store.ts";
import { page, plain, queryValue, redirect } from "../http.ts";
import { addressConfirmPage, addressPage, connectorDetailPage, keyPage, removePage, turnOffPage } from "../pages/connector-detail.ts";
import { setupConnectorPage, turnOnPage } from "../pages/connector-setup.ts";
import { addConnectorPage, connectorsPage } from "../pages/connectors.ts";
import type { Context, Handler, Record, Routes } from "./context.ts";
import { doOnDashboard } from "./propose.ts";

export interface ConnectorsDeps {
  store: InstallStore;
  drafts: Pick<Drafts, "remove">;
  notes: Pick<ConnectorNotes, "read" | "clear">;
  setup: ConnectorSetup;
  /** Only to ask whether a key is saved. The Dashboard never reads a key. */
  secrets: Pick<SecretStore, "hint">;
  actions: Pick<Confirmation, "propose" | "approveOnDashboard">;
  record: Record;
}

const NOT_FOUND = () => plain(404, "There is no such connector.");
const ADDRESS_LIMIT = 200;

/** Add, check, turn on and off, change and remove the apps AssistAnt can use. Turning on and changing the address happen on the owner's own click. */
export function connectorRoutes(deps: ConnectorsDeps): Routes {
  const { store, setup, record } = deps;
  const entryOf = (name: string | undefined): CatalogueEntry | undefined => store.catalogue().find((c) => c.id === name);
  const rowOf = (id: string) => store.records().find((r) => r.id === id);
  const keyName = (entry: CatalogueEntry): string | undefined => (entry.manifest.auth.type === "none" ? undefined : entry.manifest.auth.secret);
  const keySaved = (entry: CatalogueEntry): boolean => {
    const name = keyName(entry);
    return name === undefined || deps.secrets.hint(entry.id, name) !== undefined;
  };
  const fromQuery = (ctx: Context) => entryOf(queryValue(ctx.req, "app"));
  const fromForm = (ctx: Context) => entryOf(ctx.form["app"]);
  const keyFrom = (ctx: Context): string => (ctx.form["key"] ?? "").trim(); // a paste often brings a space or line break
  const helperState = (entry: CatalogueEntry): { helper?: "ready" | "missing" } => (entry.manifest.helper ? { helper: setup.helperReady(entry.id) ? "ready" : "missing" } : {});
  const detailLink = (entry: CatalogueEntry, result?: string): string => `/connectors/detail?app=${encodeURIComponent(entry.id)}${result ? `&result=${result}` : ""}`;

  const list: Handler = (ctx) => {
    const summaries = new Map(store.catalogue().map((c) => [c.id, c.summary]));
    const added = new Set(store.records().map((r) => r.id));
    const drafts = store.catalogue().filter((c) => c.draft && !added.has(c.id));
    return page(200, connectorsPage(store.records(), summaries, store.catalogue().some((c) => !added.has(c.id)), ctx.chrome!, drafts));
  };

  const add: Handler = (ctx) => page(200, addConnectorPage(store.catalogue(), new Set(store.records().map((r) => r.id)), ctx.chrome!));

  const showSetup: Handler = (ctx) => {
    const entry = fromQuery(ctx);
    if (!entry) return NOT_FOUND();
    const row = rowOf(entry.id);
    return row?.enabled ? redirect(detailLink(entry)) : page(200, setupConnectorPage(entry, { ...helperState(entry), ...(row ? { address: row.baseUrl, asked: row.values ?? {}, keySaved: keySaved(entry) } : {}) }, ctx.chrome!));
  };

  const runSetup: Handler = async (ctx) => {
    const entry = fromForm(ctx);
    if (!entry) return NOT_FOUND();
    const address = (ctx.form["address"] ?? "").trim();
    if (address.length > ADDRESS_LIMIT) return page(400, setupConnectorPage(entry, { address: "", problem: { field: "address", text: "That address is too long." } }, ctx.chrome!));
    const asked = Object.fromEntries((entry.manifest.asked ?? []).map((a) => [a.name, (ctx.form[`v_${a.name}`] ?? "").trim()]));
    const result = await setup.prepare({ id: entry.id, baseUrl: address, key: keyFrom(ctx), values: asked });
    if (!result.ok) {
      record("check_connector", "refused", { app: entry.id, field: result.field });
      return page(400, setupConnectorPage(entry, { ...helperState(entry), address, asked, problem: { field: result.field, text: result.problem } }, ctx.chrome!));
    }
    record("check_connector", "ok", { app: entry.id });
    return page(200, turnOnPage(entry, entry.manifest.helper?.address ?? address, addressesOf(result).allowedAddresses, ctx.chrome!, result.failed, asked));
  };

  const turnOn: Handler = async (ctx) => {
    const entry = fromForm(ctx);
    if (!entry) return NOT_FOUND();
    // The address comes from the check the owner just passed, never from this form.
    const staged = setup.stage(entry.id);
    if (!staged.ok) return page(400, setupConnectorPage(entry, { ...helperState(entry), problem: { field: "app", text: staged.error } }, ctx.chrome!));
    const changes = entry.manifest.writes.filter((w) => w.sends === undefined).length;
    const to = destinationWords(entry.manifest, staged.values);
    const messages = entry.manifest.writes.some((w) => w.sends !== undefined) ? `, send messages to ${to || "you"} without asking (${requestWords(entry.manifest, staged.baseUrl, staged.values)})` : "";
    const result = await doOnDashboard(deps.actions, {
      kind: TURN_ON_KIND,
      params: { id: entry.id, baseUrl: staged.baseUrl, network: staged.network, ...addressesOf(staged), ...(staged.values ? { values: staged.values } : {}) },
      summary: `turn on ${entry.name} at ${staged.baseUrl}. It can look things up without asking${messages}${changes ? `, and make ${changes} kind${changes === 1 ? "" : "s"} of change, each only after you confirm it` : ""}`,
    }, staged.keep);
    if (!result.ok) return page(409, setupConnectorPage(entry, { ...helperState(entry), address: staged.baseUrl, problem: { field: "app", text: result.text } }, ctx.chrome!));
    record("turn_on_connector", "ok", { app: entry.id, address: staged.baseUrl });
    return redirect(detailLink(entry, "on"));
  };

  const detail: Handler = async (ctx) => {
    const entry = fromQuery(ctx);
    const row = entry && rowOf(entry.id);
    if (!entry || !row) return NOT_FOUND();
    const status = row.enabled ? await setup.status(entry.id) : undefined;
    return page(200, connectorDetailPage(entry, row, status, keySaved(entry), queryValue(ctx.req, "result"), ctx.chrome!, deps.notes.read(entry.id)));
  };

  const askTurnOff: Handler = (ctx) => {
    const entry = fromQuery(ctx);
    return entry && rowOf(entry.id)?.enabled ? page(200, turnOffPage(entry, ctx.chrome!)) : NOT_FOUND();
  };
  const turnOff: Handler = (ctx) => {
    const entry = fromForm(ctx);
    if (!entry) return NOT_FOUND();
    const done = setup.turnOff(entry.id);
    if (!done.ok) return plain(409, done.error);
    record("turn_off_connector", "ok", { app: entry.id });
    return redirect(detailLink(entry, "off"));
  };

  const askRemove: Handler = (ctx) => {
    const entry = fromQuery(ctx);
    return entry && rowOf(entry.id) ? page(200, removePage(entry, ctx.chrome!)) : NOT_FOUND();
  };
  const remove: Handler = (ctx) => {
    const entry = fromForm(ctx);
    if (!entry) return NOT_FOUND();
    const done = setup.remove(entry.id);
    if (!done.ok) return plain(409, done.error);
    deps.notes.clear(entry.id);
    record("remove_connector", "ok", { app: entry.id });
    return redirect("/connectors");
  };

  const askKey: Handler = (ctx) => {
    const entry = fromQuery(ctx);
    return entry && !entry.manifest.helper && rowOf(entry.id)?.enabled ? page(200, keyPage(entry, undefined, ctx.chrome!)) : NOT_FOUND();
  };
  const saveKey: Handler = async (ctx) => {
    const entry = fromForm(ctx);
    if (!entry) return NOT_FOUND();
    const done = await setup.replaceKey(entry.id, keyFrom(ctx));
    if (!done.ok) {
      record("replace_connector_key", "refused", { app: entry.id }); // the key itself is never written down
      return page(400, keyPage(entry, done.error, ctx.chrome!));
    }
    record("replace_connector_key", "ok", { app: entry.id });
    return redirect(detailLink(entry, "key_saved"));
  };

  const askAddress: Handler = (ctx) => {
    const entry = fromQuery(ctx);
    const row = entry && rowOf(entry.id);
    return entry && !entry.manifest.helper && row?.enabled ? page(200, addressPage(entry, row.baseUrl, undefined, ctx.chrome!)) : NOT_FOUND();
  };
  const changeAddress: Handler = async (ctx) => {
    const entry = fromForm(ctx);
    const row = entry && rowOf(entry.id);
    if (!entry || !row?.enabled) return NOT_FOUND();
    const address = (ctx.form["address"] ?? "").trim();
    if (address.length > ADDRESS_LIMIT) return page(400, addressPage(entry, "", "That address is too long.", ctx.chrome!));
    const checked = await setup.checkAddress(entry.id, address);
    if (!checked.ok) {
      record("check_address", "refused", { app: entry.id, address });
      return page(400, addressPage(entry, address, checked.problem, ctx.chrome!));
    }
    if (ctx.form["sure"] !== "yes") return page(200, addressConfirmPage(entry, row.baseUrl, address, ctx.chrome!));
    const result = await doOnDashboard(deps.actions, {
      kind: CHANGE_ADDRESS_KIND,
      params: { id: entry.id, baseUrl: address, network: checked.network, ...addressesOf(checked) },
      summary: `change the address of ${entry.name} from ${row.baseUrl} to ${address}. The saved key will be sent to the new address`,
    });
    if (!result.ok) return page(409, addressPage(entry, address, result.text, ctx.chrome!));
    record("change_address", "ok", { app: entry.id, address });
    return redirect(detailLink(entry, "address_changed"));
  };

  const deleteNotes: Handler = (ctx) => {
    const entry = fromForm(ctx);
    if (!entry || !rowOf(entry.id)) return NOT_FOUND();
    deps.notes.clear(entry.id);
    record("delete_connector_notes", "ok", { app: entry.id });
    return redirect(detailLink(entry));
  };

  const deleteDraft: Handler = (ctx) => {
    const entry = fromForm(ctx);
    if (!entry?.draft || rowOf(entry.id)) return NOT_FOUND();
    deps.drafts.remove(entry.id);
    deps.notes.clear(entry.id); // another connector may get the same id later
    record("delete_connector_draft", "ok", { app: entry.id });
    return redirect("/connectors");
  };

  return {
    "POST /connectors/delete-draft": deleteDraft,
    "POST /connectors/delete-notes": deleteNotes,
    "GET /connectors": list,
    "GET /connectors/add": add,
    "GET /connectors/setup": showSetup,
    "POST /connectors/setup": runSetup,
    "POST /connectors/turn-on": turnOn,
    "GET /connectors/detail": detail,
    "GET /connectors/turn-off": askTurnOff,
    "POST /connectors/turn-off": turnOff,
    "GET /connectors/remove": askRemove,
    "POST /connectors/remove": remove,
    "GET /connectors/key": askKey,
    "POST /connectors/key": saveKey,
    "GET /connectors/address": askAddress,
    "POST /connectors/address": changeAddress,
  };
}
