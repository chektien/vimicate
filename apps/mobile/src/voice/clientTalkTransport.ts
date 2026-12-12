import type { OpenClawClient } from '../gateway/OpenClawClient';
import { CONSULT_CHECK_WAIT_MS, reconcileConsultRuns } from './consultRunReconciler';
import { TALK_CLOSE_DISPOSITION_CAPABILITY, talkOutcomeUnknown, type TalkTransport } from './talkTransport';

const timers = { setTimeout: (run: () => void, ms: number) => setTimeout(run, ms), clearTimeout: (handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>), now: () => globalThis.performance?.now?.() ?? Date.now() };

/** Adapts the app's one operator connection to the Live Voice port. */
export function clientTalkTransport(client: OpenClawClient): TalkTransport {
  return {
    connectionRevision: () => client.connectionRevision,
    connected: () => client.status === 'connected',
    supportsCloseDisposition: () => client.talk.has(TALK_CLOSE_DISPOSITION_CAPABILITY),
    request: (method, params, timeoutMs) => client.request(method, params, timeoutMs),
    subscribeTalkEvents: listener => client.talk.subscribe(listener),
    subscribeConnectionRetired: listener => client.talk?.onRetired?.(listener) ?? (() => undefined),
    // A consult whose terminal frame never arrived is ended once the Gateway says its run finished.
    subscribeConsultRuns: (sessionKey, listener) => reconcileConsultRuns(sessionKey, inner => client.talk.subscribeConsultRuns(inner), runId => client.waitForRun(runId, CONSULT_CHECK_WAIT_MS), listener, timers),
    requestOwned: (method, params, timeoutMs, late) => {
      // The channel mints this request's id, so its late answer can be matched to it.
      const id = client.talk.arm(method);
      const revision = client.connectionRevision;
      let request: Promise<unknown>;
      try { request = client.request(method, params, timeoutMs); } finally { client.talk.disarm(); }
      return request.catch((error: unknown) => {
        // Only an unknown outcome on the same, unretired socket keeps a late slot; its lifetime starts now, at the deadline.
        const retired = client.connectionRevision !== revision || client.status === 'error' || client.status === 'disconnected';
        if (talkOutcomeUnknown(error) && !retired) client.talk.expectLate(id, late);
        throw error;
      });
    },
  };
}
