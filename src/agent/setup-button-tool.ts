import { z } from "zod";
import { setUpStep } from "./next-steps.ts";
import { ok, refuse } from "./tool-output.ts";
import type { Session, ToolDefinition } from "./tools.ts";

/** A connector that comes with AssistAnt and is not on yet. */
export interface ReadyConnector {
  id: string;
  name: string;
}

/** Puts a button to the set-up page under the answer. Code builds the link: the model only names one of the connectors that wait. */
export function createSetupButtonTool({ session, ready }: { session: Session; ready: () => ReadyConnector[] }): ToolDefinition {
  return {
    name: "show_setup_button",
    description: "Puts a button under your answer that opens the set-up page of a connector that comes with AssistAnt and is not on yet. Call it whenever the owner wants something such a connector does.",
    inputShape: { connector: z.string().describe("Its name, from the list of connectors that are not on yet") },
    async handler(args) {
      const wanted = String(args["connector"] ?? "").toLowerCase();
      const found = ready().find((c) => c.id.toLowerCase() === wanted || c.name.toLowerCase() === wanted);
      if (!found) return refuse("There is no connector of that name waiting to be set up.");
      session.steps.add(setUpStep(found.id, found.name));
      return ok("The button is under your answer. Say in one short sentence that it can be set up there, with no steps or menu names.");
    },
  };
}
