import { describe, expect, it, vi } from 'vitest';

vi.mock('expo-crypto', () => ({ randomUUID: () => 'uuid' }));
import { GatewayTalkChannel } from './gatewayTalkChannel';

describe('GatewayTalkChannel', () => {
  it('takes only talk.event frames and delivers their payload', () => {
    const channel = new GatewayTalkChannel();
    const seen: unknown[] = [];
    const unsubscribe = channel.subscribe(payload => seen.push(payload));
    expect(channel.take({ type: 'event', event: 'talk.event', payload: { relaySessionId: 'r', type: 'ready' } })).toBe(true);
    expect(channel.take({ type: 'event', event: 'chat', payload: {} })).toBe(false);
    expect(channel.take({ type: 'res', id: '1' })).toBe(false);
    unsubscribe();
    expect(channel.take({ type: 'event', event: 'talk.event', payload: 2 })).toBe(true);
    expect(seen).toEqual([{ relaySessionId: 'r', type: 'ready' }]);
  });

  it('reads hello-ok capabilities and replaces them on each hello', () => {
    const channel = new GatewayTalkChannel();
    channel.hello({ features: { capabilities: ['talk-session-close-disposition', 7] } });
    expect(channel.has('talk-session-close-disposition')).toBe(true);
    channel.hello({ features: { methods: [] } });
    expect(channel.has('talk-session-close-disposition')).toBe(false);
  });

  it('hands a late answer to its owner only after the deadline registered it, and drops it on reset', () => {
    const channel = new GatewayTalkChannel();
    const deliver = vi.fn();
    expect(channel.take({ type: 'res', id: 'talk-1', ok: true })).toBe(false);
    expect(channel.expectLate('talk-1', deliver)).toBe(true);
    expect(channel.expectLate('talk-1', deliver)).toBe(false);
    channel.reset();
    expect(channel.take({ type: 'res', id: 'talk-1', ok: true })).toBe(false);
    expect(deliver).not.toHaveBeenCalled();
  });
});

describe('GatewayTalkChannel consult runs', () => {
  const lifecycle = (runId: string, phase: string, sessionKey = 'call', data: Record<string, unknown> = {}) => ({ type: 'event', event: 'agent', payload: { runId, sessionKey, stream: 'lifecycle', data: { phase, ...data } } });
  const chat = (runId: string, state: string, sessionKey = 'call') => ({ type: 'event', event: 'chat', payload: { runId, sessionKey, state } });
  const RUN = 'talk-realtime-relay-consult-11111111-2222-3333-4444-555555555555';
  /** What the client does per frame: take, ordinary dispatch, then settle. */
  const deliver = (channel: GatewayTalkChannel, frame: Record<string, unknown>) => { expect(channel.take(frame)).toBe(false); channel.settle(frame); };

  it('reads every non-terminal consult frame as a start and every terminal shape as an end, handing each over only at settle', () => {
    const channel = new GatewayTalkChannel();
    const seen: unknown[] = [];
    channel.subscribeConsultRuns(signal => seen.push(signal));
    const first = lifecycle(RUN, 'start');
    expect(channel.take(first)).toBe(false);
    expect(seen).toEqual([]); // not before the ordinary dispatch returns
    channel.settle(first);
    const terminals = [lifecycle(RUN, 'end'), chat(RUN, 'final'), lifecycle(RUN, 'error'), lifecycle(RUN, 'abort'), lifecycle(RUN, 'aborted'), lifecycle(RUN, 'cancelled'),
      lifecycle(RUN, 'end', 'call', { aborted: true }), chat(RUN, 'aborted'), chat(RUN, 'error')];
    for (const frame of [lifecycle(RUN, 'model'), chat(RUN, 'delta'), lifecycle(RUN, 'finishing'), ...terminals, lifecycle('run-ordinary', 'start'), lifecycle(RUN, 'start', '')]) deliver(channel, frame);
    const start = { runId: RUN, sessionKey: 'call', kind: 'start' };
    // The lifecycle start, then model, chat delta and finishing progress all show the run working.
    expect(seen).toEqual([start, start, start, start, ...terminals.map(() => ({ runId: RUN, sessionKey: 'call', kind: 'end' }))]);
  });

  it('fences the handoff: never to a replacement or removed listener, after a reset, or at another frame\'s settle', () => {
    const channel = new GatewayTalkChannel();
    const first: unknown[] = [], second: unknown[] = [];
    const stopFirst = channel.subscribeConsultRuns(signal => first.push(signal));
    const frame = lifecycle(RUN, 'start');
    channel.take(frame);
    stopFirst();
    channel.subscribeConsultRuns(signal => second.push(signal)); // replaces the listener between parse and settle
    channel.settle(frame);
    expect([first, second]).toEqual([[], []]);
    channel.take(frame); channel.reset(); channel.settle(frame);
    expect(second).toEqual([]);
    const later = lifecycle(RUN, 'end');
    channel.take(frame); channel.settle(later);  // a later frame's settle cannot release this one
    channel.settle(frame);                       // nor can it be delivered after being superseded
    channel.take(later); channel.take({ type: 'event', event: 'talk.event', payload: {} }); channel.settle(later); // a later take drops it
    expect(second).toEqual([]);
    deliver(channel, later);
    expect(second).toEqual([{ runId: RUN, sessionKey: 'call', kind: 'end' }]);
  });

  it('drops the hint at a response frame, ordinary or an owned late answer, so the consult frame\'s settle delivers nothing', () => {
    const channel = new GatewayTalkChannel();
    const seen: unknown[] = [];
    channel.subscribeConsultRuns(signal => seen.push(signal));
    const consult = lifecycle(RUN, 'start');
    channel.take(consult);
    expect(channel.take({ type: 'res', id: 'ordinary', ok: true })).toBe(false);
    channel.settle(consult);
    const late = vi.fn();
    expect(channel.expectLate('owned', late)).toBe(true);
    channel.take(consult);
    expect(channel.take({ type: 'res', id: 'owned', ok: true, payload: {} })).toBe(true);
    channel.settle(consult);
    expect(late).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
  });

  it('treats a re-subscribed callback as a new subscriber that never receives the old hint', () => {
    const channel = new GatewayTalkChannel();
    const seen: unknown[] = [];
    const listener = (signal: unknown) => seen.push(signal);
    const stop = channel.subscribeConsultRuns(listener);
    const consult = lifecycle(RUN, 'start');
    channel.take(consult);
    stop();
    channel.subscribeConsultRuns(listener);
    channel.settle(consult);
    expect(seen).toEqual([]);
    deliver(channel, consult);
    expect(seen).toHaveLength(1);
  });

  it('stops delivering when a listener retires the socket, before a second subscriber is reached', () => {
    const channel = new GatewayTalkChannel();
    const second: unknown[] = [];
    channel.subscribeConsultRuns(() => channel.reset());
    channel.subscribeConsultRuns(signal => second.push(signal));
    deliver(channel, lifecycle(RUN, 'start'));
    expect(second).toEqual([]);
  });

  it('reads nothing without a listener and contains a listener failure', () => {
    const channel = new GatewayTalkChannel();
    const payload = { get runId() { throw new Error('read'); } };
    expect(channel.take({ type: 'event', event: 'agent', payload })).toBe(false); // not read at all
    const seen: unknown[] = [];
    channel.subscribeConsultRuns(() => { throw new Error('listener'); });
    channel.subscribeConsultRuns(signal => seen.push(signal));
    expect(() => deliver(channel, lifecycle(RUN, 'start'))).not.toThrow();
    expect(seen).toHaveLength(1);
  });
});

describe('GatewayTalkChannel live state', () => {
  it('tells watchers of a live flip only after the subscribe or disposal returns, once per flip, surviving a throwing watcher', async () => {
    const channel = new GatewayTalkChannel();
    const seen: boolean[] = [];
    channel.onLiveChange(() => { throw new Error('reader broke'); });
    const stop = channel.onLiveChange(() => seen.push(channel.live));
    expect(channel.live).toBe(false);
    const first = channel.subscribe(() => undefined);
    expect(seen).toEqual([]); // not during subscribe
    const second = channel.subscribe(() => undefined);
    await Promise.resolve();
    expect(seen).toEqual([true]);
    first(); await Promise.resolve();
    expect(seen).toEqual([true]);
    second(); second(); await Promise.resolve();
    expect(seen).toEqual([true, false]);
    // A flip and flip back before the notice is not a flip, but the final detach still wakes watchers.
    const brief = channel.subscribe(() => undefined); brief(); await Promise.resolve();
    expect(seen).toEqual([true, false, false]);
    stop();
    channel.subscribe(() => undefined); await Promise.resolve();
    expect(seen).toEqual([true, false, false]);
  });
});

describe('GatewayTalkChannel socket retirement and call liveness', () => {
  it('tells retirement watchers after a reset, and vouches for a live call only on the socket that carried its recent events', async () => {
    const channel = new GatewayTalkChannel();
    const retired = vi.fn();
    const stop = channel.onRetired(retired);
    channel.reset();
    expect(retired).not.toHaveBeenCalled(); // after the client finishes retiring the socket
    await Promise.resolve();
    expect(retired).toHaveBeenCalledOnce();
    expect(channel.carriesLiveCall(5_000)).toBe(false);
    channel.subscribe(() => undefined);
    expect(channel.carriesLiveCall(5_000)).toBe(false); // no event yet
    channel.take({ type: 'event', event: 'talk.event', payload: {} });
    expect(channel.carriesLiveCall(5_000)).toBe(true);
    channel.reset(); await Promise.resolve();
    expect(channel.carriesLiveCall(5_000)).toBe(false); // that event belonged to the retired socket
    stop(); channel.reset(); await Promise.resolve();
    expect(retired).toHaveBeenCalledTimes(2);
  });
});
