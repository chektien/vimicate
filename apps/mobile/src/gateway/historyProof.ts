import type { HistoryReadOrigin } from '../diagnostics/historyReadLedger';

/**
 * The Vimicate plugin's per-session history completeness proof (BUG-337). The
 * proof is an opaque digest of everything a `chat.history` read composes that
 * can change a question, a final, an edit, a compaction or a deletion. The
 * plugin answers one only for a visible, idle session without queued input. A
 * proof fetched before a successful read, and a later proof equal to it for
 * the same generation, mean that read is still complete. Anything else (an old
 * plugin, a failure, a malformed reply, a key without a proof) is no proof, and
 * the caller reads as it would without one.
 */
export const HISTORY_PROOF_METHOD = 'vimicate.history.proof';
export const MAX_PROOF_ROUTES = 32;
/** A proof is small and cheap on the Gateway. A slower answer is treated as a failure. */
export const PROOF_TIMEOUT_MS = 2_000;
/** After a timeout or a failure other than an old plugin, nobody asks again on that connection for this long. */
export const PROOF_COOLING_MS = 60_000;
/** How long a read that cannot be skipped waits for its proof before it proceeds without one. */
export const PROOF_BRIEF_WAIT_MS = 300;
export type HistoryProof = { sessionId: string; proof: string };
type Request = (method: string, params: Record<string, unknown>, timeoutMs: number, origin: HistoryReadOrigin) => Promise<unknown>;
export type ProofClient = { request: Request; readonly connectionRevision: number; readonly status: string };

const PROOF = /^[a-f0-9]{64}$/;
const ROUTE = /^agent:[A-Za-z0-9_-]+:.+$/;
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** Exact checks. One malformed entry rejects the whole reply, since its order or scope cannot be trusted. */
export function parseHistoryProofs(payload: unknown, routes: readonly string[]): Map<string, HistoryProof> {
  const proofs = new Map<string, HistoryProof>();
  if (!record(payload) || payload.schemaVersion !== 1 || !Array.isArray(payload.sessions) || payload.sessions.length > routes.length) return proofs;
  const asked = new Set(routes); const seen = new Set<string>();
  for (const entry of payload.sessions) {
    if (!record(entry) || typeof entry.sessionKey !== 'string' || !asked.has(entry.sessionKey) || seen.has(entry.sessionKey)) return new Map();
    seen.add(entry.sessionKey);
    if (entry.proof === undefined && entry.sessionId === undefined) continue;
    if (typeof entry.sessionId !== 'string' || !entry.sessionId || entry.sessionId.length > 128 || typeof entry.proof !== 'string' || !PROOF.test(entry.proof)) return new Map();
    proofs.set(entry.sessionKey, { sessionId: entry.sessionId, proof: entry.proof });
  }
  return proofs;
}

/** The plugin is too old for the method: no other answer means that. */
export function historyProofUnsupported(error: unknown) {
  return error instanceof Error && (error as { gatewayCode?: unknown }).gatewayCode === 'INVALID_REQUEST'
    && error.message.includes(`unknown method: ${HISTORY_PROOF_METHOD}`);
}

/** Same generation and same digest. Both sides must be present. */
export function sameHistoryProof(before: HistoryProof | undefined, after: HistoryProof | undefined, sessionId: string | undefined) {
  return Boolean(before && after && sessionId && before.sessionId === sessionId && after.sessionId === sessionId && before.proof === after.proof);
}

/** `waitMs` bounds how long the caller waits. A reply after it is dropped, since the read it would vouch for has already begun. */
export type ProofReadOptions = { waitMs?: number };

/**
 * Proof reads for one client, never throwing. Up to 32 routes per call. After
 * an old plugin refuses the method it is not asked again on that connection.
 * After a timeout or any other failure it is not asked again on that
 * connection for a cooling period, so a slow or broken Gateway method costs
 * each read at most one bounded wait.
 */
export class HistoryProofReader {
  private unsupportedOn: number | undefined;
  private cooling: { connection: number; until: number } | undefined;
  constructor(private readonly client: () => ProofClient | undefined, private readonly now: () => number = Date.now) {}

  /** False when a read would answer nothing without asking: disconnected, an old plugin, or cooling after a failure. */
  available() {
    const client = this.client();
    if (!client || client.status !== 'connected') return false;
    const connection = client.connectionRevision;
    return this.unsupportedOn !== connection && !(this.cooling?.connection === connection && this.now() < this.cooling.until);
  }

  read(sessionKeys: readonly string[], origin: HistoryReadOrigin, { waitMs }: ProofReadOptions = {}): Promise<Map<string, HistoryProof>> {
    const reply = this.ask(sessionKeys, origin);
    return waitMs === undefined ? reply : withinWait(reply, waitMs, new Map());
  }

  private async ask(sessionKeys: readonly string[], origin: HistoryReadOrigin): Promise<Map<string, HistoryProof>> {
    const client = this.client();
    const routes = [...new Set(sessionKeys)].filter(key => ROUTE.test(key) && key.length <= 1024);
    const proofs = new Map<string, HistoryProof>();
    if (!client || !routes.length || !this.available()) return proofs;
    const connection = client.connectionRevision;
    for (let at = 0; at < routes.length; at += MAX_PROOF_ROUTES) {
      if (!this.available() || client.connectionRevision !== connection) break;
      const batch = routes.slice(at, at + MAX_PROOF_ROUTES);
      try {
        for (const [key, proof] of parseHistoryProofs(await client.request(HISTORY_PROOF_METHOD, { routes: batch }, PROOF_TIMEOUT_MS, origin), batch)) proofs.set(key, proof);
      } catch (error) {
        if (historyProofUnsupported(error)) this.unsupportedOn = connection;
        else this.cooling = { connection, until: this.now() + PROOF_COOLING_MS };
        break;
      }
    }
    // A proof read across a reconnect may describe the old connection's view.
    return client.connectionRevision === connection ? proofs : new Map();
  }
}

/** `value`, or `fallback` when it has not settled within `waitMs`. The value is never awaited past that. */
export function withinWait<T>(value: Promise<T>, waitMs: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>(resolve => { timer = setTimeout(() => resolve(fallback), waitMs); });
  return Promise.race([value, late]).finally(() => clearTimeout(timer));
}

const shared = new WeakMap<object, HistoryProofReader>();
/** One reader per client, so every consumer shares what it learned about the method on that connection. */
export function historyProofReaderFor(client: ProofClient): HistoryProofReader {
  let reader = shared.get(client);
  if (!reader) { reader = new HistoryProofReader(() => client); shared.set(client, reader); }
  return reader;
}
