import { expect, it } from 'vitest';
import { voiceDropDetail } from './voiceDropRecord';
import { VoiceUplinkLedger, voiceUplinkText } from './voiceUplinkLedger';

function ledgerAt() {
  let now = 0;
  const ledger = new VoiceUplinkLedger(() => now, () => 0);
  return { ledger, advance: (ms: number) => { now += ms; } };
}

it('names a lost relay with what was unanswered and whether the app kept running', () => {
  const { ledger, advance } = ledgerAt();
  const { call } = ledger.begin();
  const first = call.sent(40); advance(40);
  call.acked(first);
  for (let index = 0; index < 75; index += 1) { call.sent(40 * (index + 1)); advance(40); }
  advance(27_000);
  call.recordOutcome({ kind: 'lost', cause: 'append-failed' }, 'listening');
  const row = ledger.snapshot().calls[0]!;
  expect(voiceDropDetail(row)).toBe('lost:append-failed in=listening after=30.0s unanswered=75 oldest=30.0s maxAck=0.0s maxGap=0.0s appStall=0.0s');
  expect(voiceUplinkText(ledger.snapshot())).toContain('unanswered=75 oldest=30000 ms');
});

it('names the step a rejoin stopped at, and fits the runtime event bound', () => {
  const { ledger, advance } = ledgerAt();
  const { call } = ledger.begin();
  call.rejoinAttempt(7); call.appStalled(123_456); advance(8_000);
  call.recordOutcome({ kind: 'failed', category: 'previous-call-closing' }, 'requesting-permission');
  const detail = voiceDropDetail(ledger.snapshot().calls[0]!)!;
  expect(detail).toBe('failed:previous-call-closing in=requesting-permission rejoin=7 after=8.0s unanswered=0 oldest=0.0s maxAck=0.0s maxGap=0.0s appStall=123.5s');
  expect(detail.length).toBeLessThanOrEqual(160);
});

it('records nothing for an end the user, a move or the idle limit caused', () => {
  for (const kind of ['user', 'switched', 'superseded', 'thread-removed', 'idle'] as const) {
    const { call } = ledgerAt().ledger.begin();
    expect(voiceDropDetail(call.counts)).toBeNull();
    call.recordOutcome({ kind }, 'listening');
    expect(voiceDropDetail(call.counts)).toBeNull();
  }
});
