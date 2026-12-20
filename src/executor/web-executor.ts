import { done, FAILED } from "./results.ts";
import type { Executor } from "../confirm/confirmation.ts";
import type { WebTaskQueue } from "../web/queue.ts";
import { WEB_KIND } from "../web/kinds.ts";

/** Starts a web task the owner agreed to share personal details with. The core runs it after this reply. */
export function createWebExecutor(queue: WebTaskQueue): Executor {
  return {
    async run(action) {
      const instruction = action.params["instruction"];
      if (action.kind !== WEB_KIND.share || typeof instruction !== "string" || instruction.trim() === "") return FAILED;
      const sendVia = action.params["sendVia"];
      const queued = queue.add({ instruction, followUp: action.params["followUp"] === true, ...(typeof sendVia === "string" ? { sendVia } : {}) }, "confirmed");
      return queued.ok ? done("started the web task") : { ok: false, message: queued.error };
    },
  };
}
