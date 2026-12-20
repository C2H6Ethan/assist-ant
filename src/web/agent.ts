import type { AuditLog } from "../audit/log.ts";
import { webSystemPrompt } from "../agent/prompt.ts";
import { createClaudeAgentRunner, type ClaudeAgentRunnerOptions } from "../agent/runner.ts";
import type { Config } from "../config/schema.ts";
import type { AgentRunner } from "../core/agent-runner.ts";

/** How long one web search may take before it is stopped. */
export const WEB_TIMEOUT_MS = 120_000;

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
    ...wiring,
  });
}
