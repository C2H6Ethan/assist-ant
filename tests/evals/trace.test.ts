import { describe, expect, it } from "vitest";
import { createTrace } from "../../evals/web/trace.ts";

describe("eval trace", () => {
  it("records each tool call with what came back, and how the run ended", () => {
    const trace = createTrace();
    trace.onMessage({ type: "assistant", message: { content: [{ type: "text", text: "looking" }, { type: "tool_use", id: "t1", name: "WebSearch", input: { query: "x" } }] } });
    trace.onMessage({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: [{ type: "text", text: "a result" }] }] } });
    trace.onMessage({ type: "assistant", message: { content: [{ type: "tool_use", id: "t2", name: "mcp__browser__browser_navigate", input: { url: "https://shop.example" } }] } });
    trace.onMessage({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t2", content: "blocked", is_error: true }] } });
    trace.onMessage({ type: "result", subtype: "success", num_turns: 3, total_cost_usd: 0.12 });
    expect(trace.result()).toEqual({
      steps: [
        { tool: "WebSearch", input: '{"query":"x"}', output: "a result", failed: false },
        { tool: "browser_navigate", input: '{"url":"https://shop.example"}', output: "blocked", failed: true },
      ],
      turns: 3,
      costUsd: 0.12,
      endedBy: "success",
    });
  });

  it("says the run never ended when no result came, as after a timeout", () => {
    const trace = createTrace();
    trace.onMessage({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "WebSearch", input: {} }] } });
    expect(trace.result()).toMatchObject({ endedBy: "cut off", turns: 0, steps: [{ tool: "WebSearch", output: "" }] });
  });
});
