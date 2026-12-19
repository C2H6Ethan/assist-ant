import type { AgentRequest, AgentResult, AgentRunner } from "../../src/core/agent-runner.ts";

/** A runner that answers from a script and records what it was asked. */
export class ScriptedAgentRunner implements AgentRunner {
  readonly requests: AgentRequest[] = [];
  private readonly handler: (req: AgentRequest, n: number) => Promise<AgentResult> | AgentResult;

  constructor(handler?: (req: AgentRequest, n: number) => Promise<AgentResult> | AgentResult) {
    this.handler = handler ?? ((req, n) => ({ text: `answer ${n}: ${req.prompt}`, sessionId: "s1" }));
  }

  run(req: AgentRequest): Promise<AgentResult> {
    this.requests.push(req);
    return Promise.resolve(this.handler(req, this.requests.length));
  }
}
