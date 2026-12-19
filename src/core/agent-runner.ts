export type Profile = "home" | "web" | "reflect";

export interface AgentRequest {
  profile: Profile;
  prompt: string;
  /** Continue an earlier conversation. */
  sessionId?: string;
  signal: AbortSignal;
}

export interface AgentResult {
  text: string;
  sessionId: string;
  error?: string;
  /** With a usage limit: when it resets, in seconds since 1970. */
  resetsAt?: number;
}

export interface AgentRunner {
  run(req: AgentRequest): Promise<AgentResult>;
}
