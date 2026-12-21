import type { AuditLog } from "../audit/log.ts";
import { webSystemPrompt } from "../agent/prompt.ts";
import { createClaudeAgentRunner, type ClaudeAgentRunnerOptions } from "../agent/runner.ts";
import type { Config } from "../config/schema.ts";
import type { AgentRunner } from "../core/agent-runner.ts";
import { WEB_TIMEOUT_MS } from "./answer.ts";

type Wiring = Pick<ClaudeAgentRunnerOptions, "audit" | "workDir" | "env" | "onUsage" | "onMessage">;

/** The web agent: a fresh conversation each time, only the browser and web search, no tools of ours (design: agent profiles). */
export function createWebAgent(config: Pick<Config, "models" | "effort" | "limits">, browserUrl: string, wiring: Wiring & { audit: AuditLog }): AgentRunner {
  return createClaudeAgentRunner({
    model: config.models.web,
    effort: config.effort.web,
    maxTurns: config.limits.maxTurnsWeb,
    maxBudgetUsd: config.limits.maxBudgetUsdWeb,
    systemPrompt: webSystemPrompt(),
    tools: [],
    browser: { url: browserUrl, builtinTools: ["WebSearch"] },
    keepSession: false,
    // Room left for the answer: a few steps, and a minute before the time is up.
    wrapUp: { afterSteps: Math.max(1, config.limits.maxTurnsWeb - 6), afterMs: WEB_TIMEOUT_MS - 60_000 },
    ...wiring,
  });
}
