import type { IncomingMessage } from "node:http";
import type { Chrome } from "../html.ts";
import type { Form, Reply } from "../http.ts";

/** What one request knows once the guards have passed. */
export interface Context {
  req: IncomingMessage;
  form: Form;
  secure: boolean;
  sessionId?: string;
  chrome?: Chrome;
}
export type Handler = (ctx: Context) => Reply | Promise<Reply>;


/** Writes one line to the audit log, if there is one. */
export type Record = (op: string, outcome: string, detail?: unknown) => void;

/** Handlers keyed by "METHOD /path". */
export type Routes = { [key: string]: Handler };
