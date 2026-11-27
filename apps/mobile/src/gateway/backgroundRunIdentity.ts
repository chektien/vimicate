/**
 * OpenClaw 11.6 names runs it starts on its own behalf, not for the user's prompt.
 * `announce:` covers subagent and sessions-send completion notices delivered
 * into a parent thread. `cron:<job>:<n>` is a cron execution. A failure of
 * either is a delivery problem, not a failed prompt.
 */
export function isBackgroundRunId(runId: string | undefined) {
  return Boolean(runId && /^(?:announce|cron):/.test(runId));
}
