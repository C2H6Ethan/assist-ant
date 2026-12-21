import { mkdirSync } from "node:fs";
import { classifyFailure, type FailureSignals } from "./failure.ts";
import { join } from "node:path";
import { createSdkMcpServer, query, tool } from "@anthropic-ai/claude-agent-sdk";
import type { AuditLog } from "../audit/log.ts";
import type { AgentRequest, AgentResult, AgentRunner } from "../core/agent-runner.ts";
import { BROWSER_SERVER, browserToolNames } from "../web/browser-tools.ts";
import { onlyWebAddresses } from "../web/navigate-rule.ts";
import { createWrapUp, type WrapUpLimits } from "../web/wrap-up.ts";
import { createToolGate, type ToolDefinition } from "./tools.ts";

const SERVER_NAME = "nas";

export interface ClaudeAgentRunnerOptions {
  model: string;
  /** How hard the model thinks before answering. Left out: the model's own default. */
  effort?: "low" | "medium" | "high";
  maxTurns: number;
  maxBudgetUsd: number;
  /** The prompt, or a function that gives it. A function is asked for it on every request. */
  systemPrompt: string | (() => string);
  /** The only tools the model gets, offered as one in-process tool server. */
  tools: ToolDefinition[];
  audit: AuditLog;
  /** Told after every finished run, with the estimated cost the SDK reports. */
  onUsage?: (use: { profile: string; costUsd: number }) => void;
  /** Keep the conversation on disk so it can be resumed. The web agent turns this off: its pages and any shared details are not worth keeping. Default true. */
  keepSession?: boolean;
  /** The web profile: an HTTP address of the browser server, and the built-in tools the model also gets (such as WebSearch). */
  browser?: { url: string; builtinTools: string[] };
  /** Built-in tools without a browser (the documentation helper only searches). */
  builtinTools?: string[];
  /** Told every message of a run as the SDK reports it. The web search tests use it to see what a run read. */
  onMessage?: (message: unknown) => void;
  /** Near these limits every tool result carries a note asking for an answer now, so a long run ends with one. */
  wrapUp?: Omit<WrapUpLimits, "now">;
  /** A folder the agent process may use for its own session files. */
  workDir: string;
  /** Tool names (without the server prefix) the deny hook lets through. Default: all of `tools`. A test uses this to check the hook. */
  gateAllows?: string[];
  /** Extra environment for the agent process: the Claude credential or a test API address. */
  env: Record<string, string> | (() => Record<string, string>);
}

/**
 * Runs the home agent through the Claude Agent SDK. The model gets no built-in tools
 * (`tools: []`), reads no settings files, and a deny hook that blocks on failure lets
 * through only the tools given here (design.md, Agent runner and profiles).
 */
export function createClaudeAgentRunner(options: ClaudeAgentRunnerOptions): AgentRunner {
  mkdirSync(join(options.workDir, "cwd"), { recursive: true, mode: 0o700 });
  const fullNames = options.tools.map((t) => `mcp__${SERVER_NAME}__${t.name}`);
  const builtins = options.browser?.builtinTools ?? options.builtinTools ?? [];
  const extraTools = [...(options.browser ? browserToolNames() : []), ...builtins];
  const gate = createToolGate([...(options.gateAllows ?? options.tools.map((t) => t.name)).map((n) => `mcp__${SERVER_NAME}__${n}`), ...extraTools], options.audit, options.browser ? { [`mcp__${BROWSER_SERVER}__browser_navigate`]: onlyWebAddresses } : {});

  return {
    async run(req: AgentRequest): Promise<AgentResult> {
      const abort = new AbortController();
      req.signal.addEventListener("abort", () => abort.abort(), { once: true });
      const server = createSdkMcpServer({
        name: SERVER_NAME,
        tools: options.tools.map((t) =>
          tool(t.name, t.description, t.inputShape, async (args) => {
            const out = await t.handler(args as Record<string, unknown>);
            return { content: [{ type: "text" as const, text: out.text }], isError: out.isError };
          }),
        ),
      });
      const wrapUp = options.wrapUp ? createWrapUp(options.wrapUp) : undefined;
      let text = "";
      let sessionId = req.sessionId ?? "";
      let error: string | undefined;
      // What Claude says about a failure, kept until we know the run really failed.
      let code: string | undefined;
      let resetsAt: number | undefined;
      // The audit line has codes only, never the text of the failure.
      const failed = (signals: FailureSignals): string => {
        const kind = classifyFailure({ ...signals, code });
        try {
          options.audit.record({ kind: "agent", op: req.profile, outcome: kind, detail: { code, status: signals.status, subtype: signals.subtype } });
        } catch {
          // The owner still has to be told what happened.
        }
        return kind;
      };
      try {
        for await (const msg of query({
          prompt: req.prompt,
          options: {
            model: options.model,
            ...(options.effort ? { effort: options.effort } : {}),
            // Never "recorded": a continued conversation must get the instructions as they are now (research.md D9).
            systemPrompt: { type: "custom", prompt: typeof options.systemPrompt === "function" ? options.systemPrompt() : options.systemPrompt, snapshot: false },
            tools: builtins,
            settingSources: [],
            strictMcpConfig: true,
            verbatimPrompts: true,
            settings: { autoMemoryEnabled: false, autoDreamEnabled: false },
            permissionMode: "dontAsk",
            allowedTools: [...fullNames, ...extraTools],
            mcpServers: { [SERVER_NAME]: server, ...(options.browser ? { [BROWSER_SERVER]: { type: "http" as const, url: options.browser.url } } : {}) },
            hooks: {
              ...(wrapUp
                ? {
                    PostToolUse: [
                      {
                        hooks: [
                          async () => {
                            const note = wrapUp();
                            return note ? { hookSpecificOutput: { hookEventName: "PostToolUse" as const, additionalContext: note } } : {};
                          },
                        ],
                      },
                    ],
                  }
                : {}),
              PreToolUse: [
                {
                  onFailure: "block",
                  hooks: [
                    async (input) => {
                      const decision = await gate({
                        hook_event_name: "PreToolUse",
                        tool_name: "tool_name" in input ? String(input.tool_name) : "",
                        tool_input: "tool_input" in input ? input.tool_input : undefined,
                        tool_use_id: "tool_use_id" in input ? String(input.tool_use_id) : "",
                      });
                      return {
                        hookSpecificOutput: {
                          hookEventName: "PreToolUse" as const,
                          permissionDecision: decision.decision,
                          ...(decision.reason ? { permissionDecisionReason: decision.reason } : {}),
                        },
                      };
                    },
                  ],
                },
              ],
            },
            maxTurns: options.maxTurns,
            maxBudgetUsd: options.maxBudgetUsd,
            persistSession: options.keepSession ?? true,
            ...(req.sessionId ? { resume: req.sessionId } : {}),
            abortController: abort,
            cwd: join(options.workDir, "cwd"),
            // An explicit environment: the agent process does not inherit ours.
            env: {
              PATH: process.env["PATH"] ?? "",
              HOME: options.workDir,
              CLAUDE_CONFIG_DIR: join(options.workDir, "config"),
              ...(typeof options.env === "function" ? options.env() : options.env),
            },
          },
        })) {
          options.onMessage?.(msg);
          if (msg.type === "assistant" && msg.error) code = msg.error;
          if (msg.type === "rate_limit_event" && msg.rate_limit_info.status === "rejected") resetsAt = msg.rate_limit_info.resetsAt;
          if (msg.type === "result") {
            sessionId = msg.session_id;
            try {
              options.onUsage?.({ profile: req.profile, costUsd: typeof msg.total_cost_usd === "number" ? msg.total_cost_usd : 0 });
            } catch {
              // Keeping the usage figures is not worth losing the answer.
            }
            if (msg.subtype === "success" && !msg.is_error) text = msg.result;
            else
              error = failed({
                subtype: msg.subtype,
                status: "api_error_status" in msg ? msg.api_error_status : undefined,
                text: "result" in msg ? msg.result : msg.errors.join(" "),
              });
          }
        }
      } catch (e) {
        // Only the kind of failure is kept: the message could carry a credential.
        error ??= failed({ text: e instanceof Error ? e.message : undefined }); // a throw after an error result says less than the result did
      }
      return { text, sessionId, ...(error ? { error } : {}), ...(error === "usage_limit" && resetsAt !== undefined ? { resetsAt } : {}) };
    },
  };
}
