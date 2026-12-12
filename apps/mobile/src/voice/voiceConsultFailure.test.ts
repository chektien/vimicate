import { describe, expect, it } from 'vitest';
import { projectGatewayEvent } from '../gateway/gatewayEventProjection';
import { runFailureDetail, runFailureNoticeText } from '../gateway/promptDeliveryNotice';
import { historyRunFailure } from '../workspace/historyRunFailure';
import { sessionFailureNotices } from '../gateway/sessionFailureNotice';

const KEY = 'agent:main:live-voice-probe-example';
const RUN = 'talk-realtime-relay-consult-00000000-0000-4000-8000-000000000001';
const TYPED = 'run-typed-00000000-0000-4000-8000-000000000002';
const REFUSAL = /^Live Voice did not hand this request to the agent\./u;

describe('a Live Voice consult the route guard did not admit', () => {
  it('needs both the consult run id and the reserved-route error', () => {
    const detail = 'Unknown model: vimicate-live-voice/blocked-runtime-unsupported';
    const text = runFailureNoticeText(detail, { runId: RUN });
    expect(text).toBe("Live Voice did not hand this request to the agent. This thread's runtime can't take voice work yet. Nothing ran and the thread's model is unchanged. Type the request to run it.\nTechnical details\nUnknown model: vimicate-live-voice/blocked-runtime-unsupported");
    expect(runFailureDetail(text)).toBe(detail);
    expect(runFailureNoticeText('Unknown model: vimicate-live-voice/blocked-unresolved', { runId: 'talk-realtime-consult-1' })).toMatch(/couldn't confirm this thread's model/u);
    // Identical prose from a typed run, or no run id, is an ordinary failure.
    expect(runFailureNoticeText(detail, { runId: TYPED })).toMatch(/^Assistant could not complete this turn/u);
    expect(runFailureNoticeText(detail)).toMatch(/^Assistant could not complete this turn/u);
    // A consult run with any other error, or text merely containing the route, is ordinary too.
    expect(runFailureNoticeText('Unknown model: other/blocked-runtime-unsupported', { runId: RUN })).toMatch(/^Assistant could not complete/u);
    expect(runFailureNoticeText(`provider said: ${detail}`, { runId: RUN })).toMatch(/^Assistant could not complete/u);
  });

  it('labels the live consult failure frame, and not a typed run with the same text', () => {
    const frame = (runId: string) => ({ event: 'chat', payload: { sessionKey: KEY, runId, state: 'error', errorMessage: 'Unknown model: vimicate-live-voice/blocked-auth-profile-pinned' } });
    expect(projectGatewayEvent(frame(RUN), KEY)?.message).toMatchObject({ role: 'error', runId: RUN, text: expect.stringMatching(/^Live Voice did not hand this request to the agent\. This thread pins an auth profile/u) });
    expect(projectGatewayEvent(frame(TYPED), KEY)?.message?.text).not.toMatch(REFUSAL);
  });

  it('labels a saved-history consult failure, and not a typed run with the same text', () => {
    const row = (runId: string) => ({ role: 'custom', customType: 'run-failed-before-reply',
      openclawRunError: { runId, summary: 'Unknown model: vimicate-live-voice/blocked-runtime-unsupported' } });
    expect(historyRunFailure(row(RUN), new Set(), KEY, undefined)?.text).toMatch(REFUSAL);
    expect(historyRunFailure(row(TYPED), new Set(), KEY, undefined)?.text).toMatch(/^This attempt failed before returning a reply/u);
  });

  it('labels a consult lifecycle failure frame, and not a typed run with the same text', () => {
    const frame = (runId: string) => ({ event: 'agent', payload: { sessionKey: KEY, runId, stream: 'lifecycle',
      data: { phase: 'error', error: 'Unknown model: vimicate-live-voice/blocked-runtime-unsupported', endedAt: 1_795_000_000_000 } } });
    expect(projectGatewayEvent(frame(RUN), KEY)?.message).toMatchObject({ role: 'error', runId: RUN, text: expect.stringMatching(REFUSAL) });
    expect(projectGatewayEvent(frame(TYPED), KEY)?.message?.text).toMatch(/^Run failed\./u);
  });

  it('labels a session census failure for a consult run, and not a typed run with the same text', () => {
    const row = (lastRunId: string) => ({ key: KEY, status: 'failed', lastRunId, lastRunError: 'Unknown model: vimicate-live-voice/blocked-unresolved' });
    const [consult, typed] = sessionFailureNotices({ sessions: [row(RUN), row(TYPED)] }, [{ sessionKey: KEY }]);
    expect(consult).toMatchObject({ runId: RUN, text: expect.stringMatching(REFUSAL) });
    expect(typed?.runId).toBe(TYPED);
    expect(typed?.text).toMatch(/^Run failed\./u);
  });
});
