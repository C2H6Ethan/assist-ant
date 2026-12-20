export interface Step {
  tool: string;
  input: string;
  output: string;
  failed: boolean;
}

export interface Trace {
  steps: Step[];
  turns: number;
  costUsd: number;
  /** The SDK's result subtype, or "cut off" when the run was stopped before it gave one. */
  endedBy: string;
}

interface Block {
  type: string;
  id?: string;
  name?: string;
  input?: unknown;
  tool_use_id?: string;
  content?: unknown;
  is_error?: boolean;
}

const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((b: { text?: unknown }) => (typeof b.text === "string" ? b.text : "")).join("\n") : "";

/** Records what an agent run did, from the SDK's messages. */
export function createTrace(): { onMessage(message: unknown): void; result(): Trace } {
  const trace: Trace = { steps: [], turns: 0, costUsd: 0, endedBy: "cut off" };
  const byId = new Map<string, Step>();
  return {
    onMessage(message) {
      const msg = message as { type: string; subtype?: string; num_turns?: number; total_cost_usd?: number; message?: { content?: unknown } };
      if (msg.type === "result") {
        trace.turns = msg.num_turns ?? 0;
        trace.costUsd = msg.total_cost_usd ?? 0;
        trace.endedBy = msg.subtype ?? "unknown";
        return;
      }
      const blocks = Array.isArray(msg.message?.content) ? (msg.message.content as Block[]) : [];
      for (const block of blocks) {
        if (block.type === "tool_use") {
          const step = { tool: (block.name ?? "").replace(/^mcp__\w+?__/, ""), input: JSON.stringify(block.input ?? {}), output: "", failed: false };
          trace.steps.push(step);
          byId.set(block.id ?? "", step);
        } else if (block.type === "tool_result") {
          const step = byId.get(block.tool_use_id ?? "");
          if (step) Object.assign(step, { output: textOf(block.content), failed: block.is_error === true });
        }
      }
    },
    result: () => trace,
  };
}
