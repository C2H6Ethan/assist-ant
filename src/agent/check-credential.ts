import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { classifyFailure } from "./failure.ts";

/** "unknown" means we could not find out (offline, busy, limit): it is never a reason to call a key bad. */
export type CredentialVerdict = "ok" | "refused" | "unknown";

export interface CredentialCheckDeps {
  /** Sends one tiny request with this environment and yields the messages that come back. */
  ask?: (env: Record<string, string>, signal: AbortController) => AsyncIterable<unknown>;
  deadlineMs?: number;
}

const DEADLINE_MS = 20_000;

/** The smallest real request: the cheapest model, no tools, one turn, nothing kept. */
async function* askClaude(env: Record<string, string>, abortController: AbortController): AsyncIterable<unknown> {
  const dir = mkdtempSync(join(tmpdir(), "claude-check-"));
  try {
    yield* query({
      prompt: "Reply with: ok",
      options: {
        model: "haiku",
        systemPrompt: "Reply with: ok",
        tools: [],
        settingSources: [],
        strictMcpConfig: true,
        maxTurns: 1,
        persistSession: false,
        abortController,
        cwd: dir,
        env: { PATH: process.env["PATH"] ?? "", HOME: dir, CLAUDE_CONFIG_DIR: dir, ...env },
      },
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export function createCredentialCheck({ ask = askClaude, deadlineMs = DEADLINE_MS }: CredentialCheckDeps = {}): (env: Record<string, string>) => Promise<CredentialVerdict> {
  return async (env) => {
    const abort = new AbortController();
    const read = async (): Promise<CredentialVerdict> => {
      try {
        for await (const msg of ask(env, abort)) {
          const m = msg as { type?: string; subtype?: string; is_error?: boolean; result?: unknown; errors?: unknown };
          if (m.type !== "result") continue;
          if (m.subtype === "success" && !m.is_error) return "ok";
          const text = typeof m.result === "string" ? m.result : Array.isArray(m.errors) ? m.errors.join(" ") : undefined;
          return classifyFailure(text) === "not_connected" ? "refused" : "unknown";
        }
        return "unknown";
      } catch (e) {
        // Only the kind is looked at: the message could carry the credential.
        return classifyFailure(e instanceof Error ? e.message : undefined) === "not_connected" ? "refused" : "unknown";
      }
    };
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<CredentialVerdict>((done) => {
      timer = setTimeout(() => {
        abort.abort();
        done("unknown");
      }, deadlineMs);
    });
    try {
      return await Promise.race([read(), limit]);
    } finally {
      clearTimeout(timer);
    }
  };
}
