export function isAssistantProjectionDiagnostic(value: string) {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return /(?:^|\b)(?:error:\s*)?content=text=.*\brole=assistant\b.*\btimestamp=/i.test(normalized);
}

/**
 * The Gateway's own frame-sequence diagnostic, sent as an `agent` frame on the
 * `error` stream with `{ reason: 'seq gap', expected, received }`. It means the
 * Gateway's per-run counter skipped. It is not a run failure, and the run's
 * final reply and history still settle the transcript. OpenClaw 2026.12.7
 * shares that counter with its chat frames, so a queued follow-up that
 * publishes progress as chat deltas raises it while the run succeeds, with a
 * received count below the expected one. Both counts must be numbers, so only
 * the Gateway's counter payload matches.
 */
export function isAgentEventSequenceGap(data: Record<string, unknown>) {
  return typeof data.reason === 'string'
    && data.reason.trim().toLowerCase() === 'seq gap'
    && isCount(data.expected)
    && isCount(data.received);
}

function isCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value);
}
