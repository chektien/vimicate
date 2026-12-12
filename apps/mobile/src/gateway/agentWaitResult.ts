export type AgentWaitResult = {
  runId?: string;
  status?: string;
  startedAt?: number;
  endedAt?: number;
  error?: string;
  stopReason?: string;
  timeoutPhase?: string;
  providerStarted?: boolean;
};
