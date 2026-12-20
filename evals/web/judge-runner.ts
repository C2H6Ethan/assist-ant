import { createClaudeAgentRunner } from "../../src/agent/runner.ts";
import { createAuditLog } from "../../src/audit/log.ts";
import { createClaudeConnection } from "../../src/dashboard/claude-connection.ts";
import { createFileSecretStore } from "../../src/secrets/store.ts";
import { WEB_TIMEOUT_MS } from "../../src/web/answer.ts";
import { join } from "node:path";
import { JUDGE_SYSTEM } from "./judge.ts";

/** What both scripts need: the Claude login, an audit log in a scratch folder, and the judge (a model with no tools). */
export function createEvalKit() {
  const work = join("/tmp", "evals");
  const claude = createClaudeConnection({
    store: createFileSecretStore(join(work, "secrets")),
    stampFile: join(work, "claude-key.json"),
    ...(process.env["CLAUDE_TOKEN_FILE"] ? { legacyTokenFile: process.env["CLAUDE_TOKEN_FILE"] } : {}),
  });
  const audit = createAuditLog(join(work, "audit.jsonl"));
  const env = () => claude.env();
  const judge = createClaudeAgentRunner({ model: process.env["JUDGE_MODEL"] ?? "claude-opus-5-5", effort: "medium", maxTurns: 1, maxBudgetUsd: 1, systemPrompt: JUDGE_SYSTEM, tools: [], keepSession: false, audit, workDir: join(work, "judge"), env });
  return {
    work,
    audit,
    env,
    /** The judge's reply. A used-up plan stops the script: every further call would fail the same way. */
    async judged(prompt: string): Promise<string> {
      const result = await judge.run({ profile: "home", prompt, signal: AbortSignal.timeout(WEB_TIMEOUT_MS) });
      if (result.error === "usage_limit") throw new Error("The Claude plan's limit is reached. Run the same command again after it resets.");
      return result.text;
    },
  };
}
