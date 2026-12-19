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
}

export interface AgentRunner {
  run(req: AgentRequest): Promise<AgentResult>;
}
