/** `promptMessageId`: the Gateway id of the run's saved prompt, where recovery reads its turn once the final can be outside the newest window. */
export type PendingFinalAnswer = { sessionKey: string; runId: string; registeredAtMs: number; exhausted?: boolean; silent?: boolean; promptMessageId?: string };

export class PendingFinalAnswerRegistry {
  private values = new Map<string, PendingFinalAnswer>();
  /** Steady probes per session since its newest registration. Memory only, never serialized. */
  private steady = new Map<string, number>();

  /** `silent`: the producer ended the run without a reply, so only its attachments are awaited, briefly. */
  register(sessionKey: string, runId: string, registeredAtMs = Date.now(), silent = false) {
    if (!sessionKey || !runId) return false;
    const key = identity(sessionKey, runId);
    const known = this.values.get(key);
    // The producer's mark can follow a completion that did not carry it.
    if (known) { if (silent && !known.silent) this.values.set(key, { ...known, silent }); return false; }
    // A new obligation restarts its session's steady decay.
    this.values.set(key, { sessionKey, runId, registeredAtMs: validTime(registeredAtMs) ?? Date.now(), ...(silent ? { silent } : {}) });
    this.steady.delete(sessionKey);
    return true;
  }
  settle(sessionKey: string, runId: string) {
    const settled = this.values.delete(identity(sessionKey, runId));
    if (!this.entries().some(entry => entry.sessionKey === sessionKey)) this.steady.delete(sessionKey);
    return settled;
  }
  steadyProbes(sessionKey: string) { return this.steady.get(sessionKey) ?? 0; }
  noteSteadyProbe(sessionKey: string) {
    if (this.entries().some(entry => entry.sessionKey === sessionKey)) this.steady.set(sessionKey, this.steadyProbes(sessionKey) + 1);
  }
  markExhausted(sessionKey: string, runId: string) {
    const key = identity(sessionKey, runId); const value = this.values.get(key); if (!value || value.exhausted) return false;
    this.values.set(key, { ...value, exhausted: true }); return true;
  }
  /** Records where the run's prompt was saved. Returns true only when that changes, so callers persist once. */
  notePrompt(sessionKey: string, runId: string, messageId: string) {
    const key = identity(sessionKey, runId);
    const value = this.values.get(key);
    if (!value || !promptId(messageId) || value.promptMessageId === messageId) return false;
    this.values.set(key, { ...value, promptMessageId: messageId });
    return true;
  }
  owns(sessionKey: string, runId: string) { return this.values.has(identity(sessionKey, runId)); }
  entries() { return [...this.values.values()]; }
  serialized() { return JSON.stringify(this.entries()); }
  restore(raw: string | null) {
    this.values.clear(); this.steady.clear(); if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw); if (!Array.isArray(parsed)) return;
      for (const value of parsed) {
        if (!isRecord(value)) continue;
        const sessionKey = text(value.sessionKey); const runId = text(value.runId); const registeredAtMs = validTime(value.registeredAtMs);
        if (!sessionKey || !runId || registeredAtMs === undefined || sessionKey.length > 1024 || runId.length > 256) continue;
        const promptMessageId = promptId(value.promptMessageId);
        this.values.set(identity(sessionKey, runId), { sessionKey, runId, registeredAtMs, ...(value.exhausted === true ? { exhausted: true } : {}),
          ...(value.silent === true ? { silent: true } : {}), ...(promptMessageId ? { promptMessageId } : {}) });
      }
    } catch { /* Invalid local recovery metadata is ignored. */ }
  }
}

export const FINAL_ANSWER_RECOVERY_DELAYS_MS = [250, 750, 1_500, 3_000, 6_000, 12_000, 24_000] as const;
/** A silent run's attachments are looked for this long, then its wait ends. */
export const SILENT_RUN_RECOVERY_DELAYS_MS = FINAL_ANSWER_RECOVERY_DELAYS_MS.slice(0, 4);
/**
 * After the fast ladder a session's obligations are rechecked at 60 s, 2 m,
 * 4 m and 8 m, then every 15 m until their answers land or their owner ends.
 * The decay bounds the cost of a final that never arrives. It never ends one.
 */
export const FINAL_ANSWER_STEADY_RECOVERY_DELAYS_MS = [60_000, 120_000, 240_000, 480_000, 900_000] as const;
export function steadyFinalAnswerRecoveryDelayMs(steadyProbes: number) {
  // A corrupt count restarts the decay rather than indexing outside it.
  const step = Number.isNaN(steadyProbes) ? 0 : Math.trunc(Math.max(0, steadyProbes));
  return FINAL_ANSWER_STEADY_RECOVERY_DELAYS_MS[Math.min(step, FINAL_ANSWER_STEADY_RECOVERY_DELAYS_MS.length - 1)]!;
}

function identity(sessionKey: string, runId: string) { return `${sessionKey}\u0000${runId}`; }
function validTime(value: unknown) { return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined; }
/** A saved Gateway id within the Gateway's own bound, never a queued input's `pending-input:` representation. */
function promptId(value: unknown) {
  const id = text(value);
  return id.length <= 1024 && !id.startsWith('pending-input:') ? id : '';
}
function text(value: unknown) { return typeof value === 'string' ? value : ''; }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
