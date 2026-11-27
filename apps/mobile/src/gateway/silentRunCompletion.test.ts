import { expect, it } from 'vitest';
import { endedWithoutReply, gatewayFrameEndedWithoutReply, gatewayFrameHasSilentAssistant } from './gatewaySilentTerminal';
import { PendingFinalAnswerRegistry } from './pendingFinalAnswerRegistry';

const end = (terminalReply: unknown, extra: object = {}) => ({ event: 'agent', payload: { sessionKey: 'one', runId: 'r', stream: 'lifecycle', data: { phase: 'end', terminalReply }, ...extra } });
it('reads only a lifecycle end or wait result the producer marked silent, and keeps it apart from a silent final frame', () => {
  expect(gatewayFrameEndedWithoutReply(end({ disposition: 'silent' }))).toBe(true); expect(gatewayFrameHasSilentAssistant(end({ disposition: 'silent' }))).toBe(false);
  for (const reply of [{ disposition: 'empty' }, { disposition: 'visible', text: 'NO_REPLY' }, { disposition: 'SILENT' }, undefined, 'silent']) expect(gatewayFrameEndedWithoutReply(end(reply))).toBe(false);
  expect(gatewayFrameEndedWithoutReply(end({ disposition: 'silent' }, { stream: 'tool' }))).toBe(false);
  expect(gatewayFrameEndedWithoutReply({ event: 'agent', payload: { stream: 'lifecycle', data: { phase: 'start', terminalReply: { disposition: 'silent' } } } })).toBe(false);
  const chat = { event: 'chat', payload: { state: 'final', message: { role: 'assistant', content: 'NO_REPLY' } } };
  expect(gatewayFrameHasSilentAssistant(chat)).toBe(true); expect(gatewayFrameEndedWithoutReply(chat)).toBe(false);
  expect(endedWithoutReply({ status: 'ok', terminalReply: { disposition: 'silent' } })).toBe(true);
  for (const receipt of [undefined, { status: 'ok' }, { terminalReply: 'silent' }]) expect(endedWithoutReply(receipt)).toBe(false);
});

it('keeps the silent mark across a relaunch and an older build can still read the entry', () => {
  const registry = new PendingFinalAnswerRegistry(); registry.register('one', 'r', 5, true); registry.register('one', 's', 6);
  const restored = new PendingFinalAnswerRegistry(); restored.restore(registry.serialized());
  expect(restored.entries()).toEqual([{ sessionKey: 'one', runId: 'r', registeredAtMs: 5, silent: true }, { sessionKey: 'one', runId: 's', registeredAtMs: 6 }]);
});

it('lets a later mark upgrade a wait registered without one, and never removes it', () => {
  const registry = new PendingFinalAnswerRegistry(); registry.register('one', 'r', 5); registry.markExhausted('one', 'r');
  expect(registry.register('one', 'r', 9, true)).toBe(false); expect(registry.entries()).toEqual([{ sessionKey: 'one', runId: 'r', registeredAtMs: 5, exhausted: true, silent: true }]);
  registry.register('one', 'r', 9); expect(registry.entries()[0]).toMatchObject({ silent: true });
});
