import { describe, expect, it, vi } from 'vitest';
import type { VoiceAudio, VoiceAudioEvent, VoiceControlEvent, VoiceInterruptionEvent, MicrophonePermission } from '../../modules/vimicate-voice';
import type { ConsultRunSignal, TalkTransport } from './talkTransport';
import { consultRunSignal } from '../gateway/consultRunSignal';
import { gatewayRequestFailure } from '../gateway/gatewayRequestDelivery';
import { ADMISSION_WAIT_MS, CLOSE_TIMEOUT_MS, CREATE_TIMEOUT_MS, GATEWAY_FULL, PREVIOUS_CALL_CLOSED, PREVIOUS_CALL_CLOSING, READY_TIMEOUT_MS, VOICE_CONTINUITY, VoiceCallOwner, type VoiceContinuity, type VoiceTimers } from './voiceCallOwner';
import type { LateResponse } from './talkTransport';
import { MAX_PENDING_MARKS, MAX_QUEUED_PLAYBACK_CHUNKS } from './voiceOutputTurns';
import { PLAYBACK_STALL_MS } from './voiceRelaySession';
import { SILENT_REPLY_CHUNK, SPEECH_REPLY_CHUNK } from './voiceReplyAudioFixture';
import { CONSULT_RESULT_WAIT_MS, RECENT_REPLY_MS, REPLY_WAIT_MS } from './voiceReplyPhase';
import { VoiceUplinkCall, voiceUplinkSnapshot, voiceUplinkText } from '../diagnostics/voiceUplinkLedger';
import { CUE_SETTLE_MS, MAX_CUE_PLAYS } from './voiceReadyCueGate';
import { END_CUE_WAIT_MS } from './voiceAudioEngine';
import { STALL_GRACE_MS } from './voiceInputBudget';
import { LOST_WORK_MS, REPLY_GRACE_MS } from './voiceIdleClock';
import { voiceDropDetail } from '../diagnostics/voiceDropRecord';

const KEY = 'agent:main:direct:app:project:example';
const OTHER = 'agent:main:direct:app:project:other';
const THIRD = 'agent:main:direct:app:project:third';
const RELAY = 'relay-1';
const AUDIO = { inputEncoding: 'pcm16', inputSampleRateHz: 24000, outputEncoding: 'pcm16', outputSampleRateHz: 24000 };
const CREATED = { relaySessionId: RELAY, audio: AUDIO, model: 'gpt-live-1-codex' };
const route = (sessionKey: string, patch: Record<string, unknown> = {}) => ({ sessionKey, found: true, sessionId: `${sessionKey}#1`, contract: 'talk-consult-route-v2',
  provider: 'opencode', model: 'glm-5.3', runtime: 'openclaw', delegation: { available: true }, enforcement: { active: true }, ...patch });

type Request = { method: string; params: Record<string, unknown>; timeoutMs: number; resolve: (value: unknown) => void; reject: (error: Error) => void; late?: (response: LateResponse) => void };

function fakeTransport({ detach = true, routeFor = (key: string): unknown => route(key) } = {}) {
  const requests: Request[] = [];
  const talkListeners = new Set<(payload: unknown) => void>();
  const consultListeners = new Set<(signal: ConsultRunSignal) => void>();
  const retiredListeners = new Set<() => void>();
  const state = { revision: 1, connected: true, status: 'connected' as 'connected' | 'error' | 'disconnected' };
  const transport: TalkTransport = {
    connectionRevision: () => state.revision,
    // Mirrors clientTalkTransport: only a connected socket is live; error and close both retire it.
    connected: () => state.connected && state.status === 'connected',
    supportsCloseDisposition: () => detach,
    request: <T,>(method: string, params: Record<string, unknown>, timeoutMs: number) => new Promise<T>((resolve, reject) => {
      // The route read answers at once unless a test takes over.
      if (method === 'vimicate.talk.route.read') { const value = routeFor(params.sessionKey as string); if (value instanceof Error) reject(value); else resolve(value as T); return; }
      requests.push({ method, params, timeoutMs, resolve: resolve as (value: unknown) => void, reject });
    }),
    subscribeTalkEvents: listener => { talkListeners.add(listener); return () => { talkListeners.delete(listener); }; },
    subscribeConsultRuns: (_sessionKey, listener) => { consultListeners.add(listener); return () => { consultListeners.delete(listener); }; },
    subscribeConnectionRetired: listener => { retiredListeners.add(listener); return () => { retiredListeners.delete(listener); }; },
    requestOwned: (method, params, timeoutMs, late) => new Promise((resolve, reject) => {
      requests.push({ method, params, timeoutMs, resolve, reject, late });
    }),
  };
  const emit = (payload: Record<string, unknown>, relay = RELAY) => [...talkListeners].forEach(listener => listener({ relaySessionId: relay, ...payload }));
  /** An `agent` or `chat` frame from a session subscription, through the real consult-run reader. */
  const frame = (event: 'agent' | 'chat', payload: Record<string, unknown>) => {
    const signal = consultRunSignal({ type: 'event', event, payload });
    if (signal) [...consultListeners].forEach(listener => listener(signal));
  };
  const pending = (method: string) => requests.filter(request => request.method === method);
  const first = (method: string) => {
    const request = pending(method)[0];
    if (!request) throw new Error(`no pending ${method}`);
    return request;
  };
  const answer = async (method: string, value: unknown = {}) => {
    const request = first(method);
    requests.splice(requests.indexOf(request), 1);
    request.resolve(value);
    await flush();
  };
  return { transport, requests, state, emit, frame, pending, first, answer, talkListeners, consultListeners, retiredListeners };
}

/**
 * `resumes` gives the fake the native interruption resume, the capability a hold needs. Its playback follows the
 * native ledger (`VimicateVoicePlaybackLedger`): audio of another epoch, an older generation, behind a rebuild
 * JavaScript has not acknowledged, or while stopped or interrupted is refused, and `played` is delivered only for
 * audio it accepted. A start on a running engine switches the epoch at once, as native does, even while
 * `startGate.hold` keeps its answer back. A resume rebuilds the engine and announces it with a restart id first.
 */
function fakeAudio(permission: MicrophonePermission = 'granted', resumes = false) {
  const listeners = new Set<(event: VoiceAudioEvent) => void>();
  const interruptionListeners = new Set<(event: VoiceInterruptionEvent) => void>();
  const controlListeners = new Set<(event: VoiceControlEvent) => void>();
  const calls: string[] = [];
  const epochs: number[] = [];
  const native = { running: false, epoch: -1, generation: 0, awaiting: null as number | null, restarts: 100, accepted: new Set<string>(),
    /** Where the engine stands against other audio, and the id of the latest interruption that began, as `VimicateVoiceEngine` keeps them. */
    interruption: 'none' as 'none' | 'interrupted' | 'endedResumable', interruptionId: 0 };
  const startGate = { hold: false, pending: [] as { resolve: () => void; reject: (error: Error) => void }[] };
  const begin = (epoch: number) => { native.epoch = epoch; native.generation = 0; native.awaiting = null; native.accepted.clear(); };
  const halt = () => { native.running = false; native.epoch = -1; native.generation = 0; native.awaiting = null; native.interruption = 'none'; native.accepted.clear(); };
  /** The engine rebuilt: queued buffers are gone, and with an id playback waits for its acknowledgment. */
  const rebuilt = (restartId?: number) => { native.accepted.clear(); native.awaiting = restartId ?? null; };
  const audio: VoiceAudio = {
    available: true,
    permission: async () => permission,
    requestPermission: async () => { calls.push('request-permission'); return 'granted'; },
    start: async epoch => {
      calls.push('start'); epochs.push(epoch);
      if (!native.running) { begin(epoch); native.interruption = 'none'; native.running = true; } else if (native.epoch !== epoch) begin(epoch);
      if (startGate.hold) await new Promise<void>((resolve, reject) => startGate.pending.push({ resolve, reject }));
      return { route: 'built-in-mic>speaker' };
    },
    enqueuePlayback: (audioBase64, epoch, generation, sequence) => {
      calls.push(`play:${audioBase64}@${generation}.${sequence}`); epochs.push(epoch);
      if (!native.running || native.interruption !== 'none' || epoch !== native.epoch || native.awaiting !== null || generation < native.generation) return;
      if (generation > native.generation) { native.generation = generation; native.accepted.clear(); }
      native.accepted.add(`${epoch}:${generation}:${sequence}`);
    },
    flushPlayback: (epoch, generation) => {
      calls.push(`flush@${generation}`); epochs.push(epoch);
      if (epoch !== native.epoch) return;
      native.generation = Math.max(native.generation, generation); native.accepted.clear();
    },
    stop: async () => { calls.push('stop'); halt(); },
    acknowledgeRestart: (epoch, restartId) => { calls.push(`ack:${restartId}`); epochs.push(epoch); if (epoch === native.epoch && native.awaiting === restartId) native.awaiting = null; },
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    subscribeInterruptions: listener => { interruptionListeners.add(listener); return () => { interruptionListeners.delete(listener); }; },
    subscribeControl: listener => { controlListeners.add(listener); return () => { controlListeners.delete(listener); }; },
    ...(resumes ? { resumeAfterInterruption: async (id: number) => {
      calls.push(`resume:${id}`);
      // Ignored unless the call runs, `id` is the latest interruption and the system advised resuming it.
      if (!native.running || id !== native.interruptionId || native.interruption !== 'endedResumable') return { resumed: false as const };
      native.interruption = 'none';
      native.restarts += 1; rebuilt(native.restarts);
      deliver({ type: 'engine', kind: 'restarted', restartId: native.restarts });
      return { resumed: true as const, route: 'built-in-mic>speaker' };
    } } : {}),
  };
  const deliver = (event: VoiceAudioEvent) => {
    [...listeners].forEach(listener => listener(event));
    if (event.type === 'interruption') [...interruptionListeners].forEach(listener => listener(event));
    if (event.type !== 'frame') { const control: VoiceControlEvent = event; [...controlListeners].forEach(listener => listener(control)); }
  };
  // Like the engine, every interruption that begins takes the next id, and its end carries the same one, unless a test sets it.
  let interruptionId = 0;
  /** `bare` sends an interruption with no id, as an older binary does. A `played` the engine would not report is dropped. */
  const emit = (raw: VoiceAudioEvent, bare = false) => {
    const event = raw.type === 'interruption' && !bare && raw.id === undefined ? { ...raw, id: raw.phase === 'began' ? ++interruptionId : interruptionId } : raw;
    if (event.type === 'played') {
      const key = `${event.epoch}:${event.generation}:${event.sequence}`;
      if (!native.accepted.has(key) || event.epoch !== native.epoch || event.generation !== native.generation || native.awaiting !== null) return;
      native.accepted.delete(key);
    }
    if (event.type === 'engine') { if (event.kind === 'restarted') rebuilt(event.restartId); else halt(); }
    if (event.type === 'interruption' && native.running) {
      if (event.phase === 'began') { native.interruption = 'interrupted'; if (event.id !== undefined) native.interruptionId = event.id; }
      else if (event.shouldResume === true && native.interruption === 'interrupted') native.interruption = 'endedResumable';
    }
    deliver(event);
  };
  const releaseStarts = () => { startGate.hold = false; startGate.pending.splice(0).forEach(start => start.resolve()); };
  /** The held starts fail as a cold native start does: it tears down what it started, and no engine notice is sent. */
  const failStarts = (error: Error) => { startGate.hold = false; halt(); startGate.pending.splice(0).forEach(start => start.reject(error)); };
  /** Native playback finished everything it accepted, reporting each buffer as the engine does. */
  const heardAll = () => {
    for (const key of [...native.accepted]) { const [epoch, generation, sequence] = key.split(':').map(Number); emit({ type: 'played', epoch: epoch!, generation: generation!, sequence: sequence! }); }
  };
  return { audio, calls, epochs, emit, listeners, interruptionListeners, controlListeners, native, startGate, releaseStarts, failStarts, heardAll };
}

function manualTimers() {
  const timers = new Map<number, { run: () => void; ms: number }>();
  let next = 0;
  const api: VoiceTimers = { setTimeout: (run, ms) => { next += 1; timers.set(next, { run, ms }); return next; }, clearTimeout: handle => { timers.delete(handle as number); } };
  const fire = (ms: number) => { for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.run(); } };
  return { api, fire };
}

/** A sent request whose answer never came: outcome unknown. */
const unknownOutcome = (message: string) => Object.assign(new Error(message), { reachedGateway: true });
/** An explicit Gateway answer. */
const refusal = (message: string, gatewayCode = 'INVALID_REQUEST') => Object.assign(new Error(message), { reachedGateway: false, gatewayCode });

/** OpenClaw's refusal of a create while the connection (or the Gateway) holds all the relays it may, draining ones included. */
const noCapacity = () => Object.assign(refusal('Error: Too many active realtime relay sessions for this connection', 'UNAVAILABLE'), { gatewayDetailCode: 'TALK_SESSION_CAPACITY' });

/** How long a start waits for its close retry before deciding. */
const CONTROL_RETRY_WAIT = 8_000;

/** Ways a route read fails without deciding anything about the thread or the plugin. */
const ROUTE_OUTAGES: [string, Error][] = [
  ['its deadline', gatewayRequestFailure('vimicate.talk.route.read timed out', true)],
  ['a lost connection', gatewayRequestFailure('Gateway disconnected', true)],
  ['a socket that was not open', gatewayRequestFailure('Gateway is not connected', false)],
  ['the plugin unavailable for now', refusal('Gateway read authority retired.', 'UNAVAILABLE')],
];

/** Explicit refusals of a route read: they decide it, and waiting changes nothing. */
const ROUTE_DENIALS: [string, Error][] = [
  ['a missing scope, which is also how a method no plugin registered answers without admin', refusal('missing scope: operator.admin', 'FORBIDDEN')],
  ['access the connection lost', refusal('connection lost access', 'FORBIDDEN')],
  ['a request the plugin calls invalid', refusal('sessionKey is required', 'INVALID_REQUEST')],
];
const ROUTE_DENIED = "OpenClaw refused the voice check for this thread. This device may lack access, or the Gateway's Vimicate plugin may be missing or out of date.";

const flush = async () => { for (let index = 0; index < 8; index += 1) await Promise.resolve(); };

/** Timers on a virtual clock in seconds, so a recorded timeline can be replayed with its real gaps. */
function clockTimers() {
  const timers = new Map<number, { run: () => void; due: number }>();
  let next = 0, now = 0;
  const api: VoiceTimers = { setTimeout: (run, ms) => { next += 1; timers.set(next, { run, due: now + ms / 1000 }); return next; }, clearTimeout: handle => { timers.delete(handle as number); } };
  const advanceTo = (seconds: number) => {
    for (;;) {
      const due = [...timers].filter(([, timer]) => timer.due <= seconds).sort((a, b) => a[1].due - b[1].due)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].due; due[1].run();
    }
    now = seconds;
  };
  return { api, advanceTo, pending: () => timers.size };
}

/** No rejoin and no hold: every loss is final, as before continuity, for tests of what a final end does. */
const NO_CONTINUITY: VoiceContinuity = { rejoinDelaysMs: [], rejoinWindowMs: 0, holdMs: 0, stableMs: 0, idleMs: 0 };

function setup(options: Parameters<typeof fakeTransport>[0] = {}, permission: MicrophonePermission = 'granted', clock?: VoiceTimers, continuity?: VoiceContinuity) {
  const gateway = fakeTransport(options), microphone = fakeAudio(permission), timers = manualTimers();
  return { gateway, microphone, timers, owner: new VoiceCallOwner(gateway.transport, microphone.audio, clock ?? timers.api, undefined, continuity) };
}

async function readyCall(options: Parameters<typeof fakeTransport>[0] = {}, clock?: VoiceTimers, continuity?: VoiceContinuity) {
  const parts = setup(options, 'granted', clock, continuity);
  const started = parts.owner.start(KEY, 'Example › main');
  await flush();
  await parts.gateway.answer('talk.session.create', CREATED);
  await started;
  parts.gateway.emit({ type: 'ready' });
  await flush();
  return parts;
}

const readyCallWithout = (options: Parameters<typeof fakeTransport>[0] = {}) => readyCall(options, undefined, NO_CONTINUITY);

const plays = (calls: string[]) => calls.filter(call => call.startsWith('play:') || call.startsWith('flush@'));

describe('VoiceCallOwner startup', () => {
  it('issues a new call identity for every call, including a later call in the same thread', async () => {
    const { owner } = setup({}, 'denied');
    expect(owner.getSnapshot().callId).toBe(0);
    await owner.start(KEY, 'Example › main');
    const first = owner.getSnapshot();
    expect(first).toMatchObject({ phase: 'failed', sessionKey: KEY });
    await owner.start(KEY, 'Example › main');
    const second = owner.getSnapshot();
    expect(second.sessionKey).toBe(KEY);
    expect(second.callId).toBeGreaterThan(first.callId);
    expect(first.callId).toBeGreaterThan(0);
  });

  it('reads the enforced route, then creates an agent-consult relay bound to the exact thread', async () => {
    const { owner, gateway, microphone } = await readyCall();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', sessionKey: KEY, threadLabel: 'Example › main', audioRoute: 'built-in-mic>speaker',
      delegates: true, workLine: 'Work runs on glm-5.3 · opencode (openclaw).' });
    expect(microphone.calls).toEqual(['start']);
    expect(gateway.requests).toHaveLength(0);
  });

  it('sends create with the relay contract and buffers events that arrive before its response', async () => {
    const { owner, gateway } = setup();
    const started = owner.start(KEY, 'Example');
    await flush();
    expect(gateway.first('talk.session.create').params).toEqual({ sessionKey: KEY, mode: 'realtime', transport: 'gateway-relay', brain: 'agent-consult' });
    gateway.emit({ type: 'ready' });
    expect(owner.getSnapshot().phase).toBe('connecting');
    await gateway.answer('talk.session.create', CREATED);
    await started;
    await flush();
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it.each([
    ['no grant', route(KEY, { enforcement: { active: false, reason: 'hook-grant-missing' } }), /hook grant \(hooks\.allowConversationAccess\) is off/u],
    ['unverified runtime', route(KEY, { enforcement: { active: false, reason: 'runtime-unavailable' } }), /can't verify this OpenClaw version/u],
    ['locked thread', route(KEY, { enforcement: { active: false, reason: 'model-selection-locked' } }), /model selection is locked/u],
    ['an old plugin', { sessionKey: KEY, found: true, sessionId: 'x', provider: 'opencode', model: 'glm-5.3', runtime: 'openclaw', delegation: { available: true } }, /doesn't report the voice route/u],
    ['a plugin without the method', Object.assign(new Error('unknown method: vimicate.talk.route.read'), { reachedGateway: false, gatewayCode: 'INVALID_REQUEST' }), /doesn't report the voice route/u],
    ['a missing thread', { sessionKey: KEY, found: false }, /could not find this thread/u],
  ])('refuses to create a relay with %s', async (_label, read, message) => {
    const { owner, gateway } = setup({ routeFor: () => read });
    await owner.start(KEY, 'Example');
    expect(owner.getSnapshot().phase).toBe('failed');
    expect(owner.getSnapshot().message).toMatch(message);
    expect(owner.getSnapshot().message).toMatch(/can't keep voice work on the thread's model yet|could not find/u);
    expect(gateway.requests).toHaveLength(0);
  });

  it.each(ROUTE_OUTAGES)('never blames the plugin when a first route read fails with %s', async (_label, outage) => {
    const { owner, gateway } = setup({ routeFor: () => outage });
    await owner.start(KEY, 'Example');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: 'OpenClaw is slow to answer. Try Live Voice again.' });
    expect(gateway.requests).toHaveLength(0);
  });

  it.each(ROUTE_DENIALS)('says OpenClaw refused, not that it is slow, for %s', async (_label, denial) => {
    const { owner, gateway } = setup({ routeFor: () => denial });
    await owner.start(KEY, 'Example');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: ROUTE_DENIED });
    expect(gateway.requests).toHaveLength(0);
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ outcome: { kind: 'failed', category: 'route-refused' } });
  });

  it('refuses a stale thread generation', async () => {
    const { owner, gateway } = setup();
    await owner.start(KEY, 'Example', 'older-generation');
    expect(owner.getSnapshot().message).toBe('This thread just changed. Try Live Voice again.');
    expect(gateway.requests).toHaveLength(0);
  });

  it('starts when enforced but delegation is unavailable, and says plainly that requests will not run', async () => {
    const { owner } = await readyCall({ routeFor: key => route(key, { provider: 'anthropic', model: 'claude-opus-5-5', runtime: 'claude-cli', delegation: { available: false, reason: 'runtime-unsupported' } }) });
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', delegates: false,
      workLine: "Requests won't run: this thread uses claude-opus-5-5 through claude-cli that Live Voice can't hand work to yet. Talk only." });
    const pinned = await readyCall({ routeFor: key => route(key, { delegation: { available: false, reason: 'auth-profile-pinned' } }) });
    expect(pinned.owner.getSnapshot().workLine).toMatch(/pins an auth profile for glm-5.3 through openclaw/u);
  });

  it('fails visibly when ready does not arrive within 12 s and detaches the relay', async () => {
    const { owner, gateway, timers } = setup();
    const started = owner.start(KEY, 'Example');
    await flush();
    await gateway.answer('talk.session.create', CREATED);
    await started;
    timers.fire(READY_TIMEOUT_MS);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: 'Live Voice did not become ready in time.' });
    expect(gateway.first('talk.session.close').params).toEqual({ sessionId: RELAY, disposition: 'detach' });
  });

  it('closes a relay whose create result fails validation', async () => {
    const { owner, gateway } = setup();
    const started = owner.start(KEY, 'Example');
    await flush();
    await gateway.answer('talk.session.create', { relaySessionId: RELAY, audio: { ...AUDIO, outputSampleRateHz: 16000 } });
    await started;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: 'OpenClaw offered a voice audio format Vimicate does not support.' });
    expect(gateway.first('talk.session.close').params).toEqual({ sessionId: RELAY, disposition: 'detach' });
  });

  it('gives up after its own create deadline and closes the relay if the create answers late', async () => {
    const { owner, gateway, timers } = setup();
    const started = owner.start(KEY, 'Example');
    await flush();
    const create = gateway.first('talk.session.create');
    expect(create.timeoutMs).toBeGreaterThan(CREATE_TIMEOUT_MS);
    timers.fire(CREATE_TIMEOUT_MS);
    await started;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: 'OpenClaw did not start Live Voice in time.' });
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
    await gateway.answer('talk.session.create', CREATED);
    expect(gateway.first('talk.session.close').params).toEqual({ sessionId: RELAY, disposition: 'detach' });
  });

  it('keeps ownership past the RPC deadline: a create answered after it is closed', async () => {
    const { owner, gateway, timers } = setup();
    const started = owner.start(KEY, 'Example');
    await flush();
    const create = gateway.first('talk.session.create');
    timers.fire(CREATE_TIMEOUT_MS);
    await started;
    // The RPC itself gives up; the transport hands the late answer to its owner instead of dropping it.
    gateway.requests.splice(gateway.requests.indexOf(create), 1);
    create.reject(unknownOutcome('talk.session.create timed out'));
    await flush();
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
    create.late?.({ ok: true, payload: CREATED });
    expect(gateway.first('talk.session.close').params).toEqual({ sessionId: RELAY, disposition: 'detach' });
  });

  it('does not close a late relay on a different connection', async () => {
    const { owner, gateway, timers } = setup();
    const started = owner.start(KEY, 'Example');
    await flush();
    timers.fire(CREATE_TIMEOUT_MS);
    await started;
    gateway.state.revision = 2;
    await gateway.answer('talk.session.create', CREATED);
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
  });

  it('closes a relay created after the call already ended', async () => {
    const { owner, gateway } = setup();
    const started = owner.start(KEY, 'Example');
    await flush();
    await owner.end();
    await gateway.answer('talk.session.create', CREATED);
    await started;
    expect(gateway.first('talk.session.close').params).toEqual({ sessionId: RELAY, disposition: 'detach' });
    expect(owner.getSnapshot().phase).toBe('ended');
  });

  it('reports a denied microphone with an actionable message and never contacts the Gateway', async () => {
    const { owner, gateway } = setup({}, 'denied');
    await owner.start(KEY, 'Example');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', permissionDenied: true });
    expect(owner.getSnapshot().message).toContain('Settings');
    expect(gateway.requests).toHaveLength(0);
  });

  it('asks for permission once when undetermined', async () => {
    const { owner, gateway, microphone } = setup({}, 'undetermined');
    void owner.start(KEY, 'Example');
    await flush();
    expect(microphone.calls).toEqual(['request-permission']);
    expect(gateway.pending('talk.session.create')).toHaveLength(1);
  });

  it('reports a missing native module and an offline Gateway', async () => {
    const parts = setup();
    const owner = new VoiceCallOwner(parts.gateway.transport, { ...parts.microphone.audio, available: false }, parts.timers.api);
    await owner.start(KEY, 'Example');
    expect(owner.getSnapshot().message).toBe('Live Voice needs a newer Vimicate build.');
    parts.gateway.state.connected = false;
    await parts.owner.start(KEY, 'Example');
    expect(parts.owner.getSnapshot().message).toBe('Connect to OpenClaw to start Live Voice.');
  });
});

describe('VoiceCallOwner intents', () => {
  it('keeps one call app-wide: same thread is a no-op that keeps the call working', async () => {
    const { owner, gateway, microphone } = await readyCall();
    await owner.start(KEY, 'Example');
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    expect(plays(microphone.calls)).toEqual(['play:AAAA@0.1']);
  });

  it('serialises two overlapping switches behind a delayed close, so only the latest thread gets a relay', async () => {
    const { owner, gateway } = await readyCall();
    const toOther = owner.start(OTHER, 'Other');
    await flush();
    expect(gateway.pending('talk.session.close')).toHaveLength(1);
    const toThird = owner.start(THIRD, 'Third');
    await flush();
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    await gateway.answer('talk.session.close');
    await toOther;
    await flush();
    expect(gateway.pending('talk.session.create').map(request => request.params.sessionKey)).toEqual([THIRD]);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'connecting', sessionKey: THIRD });
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-3' });
    await toThird;
    gateway.emit({ type: 'ready' }, 'relay-3');
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', sessionKey: THIRD });
  });

  it('a start superseded while its create is in flight closes that relay before creating the next', async () => {
    const { owner, gateway } = setup();
    const first = owner.start(KEY, 'Example');
    await flush();
    const second = owner.start(OTHER, 'Other');
    await gateway.answer('talk.session.create', CREATED);
    await first;
    await flush();
    expect(gateway.first('talk.session.close').params).toEqual({ sessionId: RELAY, disposition: 'detach' });
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    await gateway.answer('talk.session.close');
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await second;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'connecting', sessionKey: OTHER });
  });

  it('End then Start waits for the ended relay to close before creating another', async () => {
    const { owner, gateway } = await readyCall();
    void owner.end();
    const restarted = owner.start(KEY, 'Example');
    await flush();
    expect(gateway.pending('talk.session.close')).toHaveLength(1);
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'connecting', sessionKey: KEY });
    await gateway.answer('talk.session.close');
    expect(gateway.pending('talk.session.create')).toHaveLength(1);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await restarted;
  });

  it('a failed start closes its relay before the next start creates one', async () => {
    const { owner, gateway } = setup();
    const failing = owner.start(KEY, 'Example');
    await flush();
    await gateway.answer('talk.session.create', { relaySessionId: RELAY, audio: { ...AUDIO, inputEncoding: 'opus' } });
    await failing;
    expect(owner.getSnapshot().phase).toBe('failed');
    const retry = owner.start(KEY, 'Example');
    await flush();
    expect(gateway.pending('talk.session.close')).toHaveLength(1);
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    await gateway.answer('talk.session.close');
    expect(gateway.pending('talk.session.create')).toHaveLength(1);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await retry;
  });

  it('ends with detach close, stops audio, and is idempotent', async () => {
    const { owner, gateway, microphone } = await readyCall();
    const ending = owner.end();
    expect(owner.getSnapshot().phase).toBe('ending');
    expect(microphone.calls).toContain('stop');
    await owner.end();
    expect(gateway.pending('talk.session.close')).toHaveLength(1);
    await gateway.answer('talk.session.close');
    await ending;
    expect(owner.getSnapshot().phase).toBe('ended');
    expect(owner.getSnapshot().message).toContain('continues in the thread');
    expect(microphone.listeners.size).toBe(0);
    expect(gateway.talkListeners.size).toBe(0);
  });

  it('uses the legacy close without the disposition capability', async () => {
    const { owner, gateway } = await readyCall({ detach: false });
    void owner.end();
    expect(gateway.first('talk.session.close').params).toEqual({ sessionId: RELAY });
  });

  it('retires the relay on a connection revision change without writing to the new connection, and the call rejoins', async () => {
    const { owner, gateway } = await readyCall();
    gateway.state.revision = 2;
    owner.observe({ threadPresent: () => true });
    expect(owner.getSnapshot().phase).toBe('rejoining');
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
  });

  it('without a rejoin budget, ends on a connection revision change', async () => {
    const { owner, gateway } = await readyCall({}, undefined, NO_CONTINUITY);
    gateway.state.revision = 2;
    owner.observe({ threadPresent: () => true });
    expect(owner.getSnapshot().phase).toBe('ended');
    expect(owner.getSnapshot().message).toContain('connection to OpenClaw dropped');
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
  });

  it('ends when the bound thread disappears', async () => {
    const { owner, gateway } = await readyCall();
    owner.observe({ threadPresent: key => key !== KEY });
    await flush();
    expect(gateway.pending('talk.session.close')).toHaveLength(1);
  });

  it('without continuity, fails with the Gateway error, ends on Gateway close, and ends on interruption', async () => {
    const readyCall = (options = {}) => readyCallWithout(options);
    const failed = await readyCall();
    failed.gateway.emit({ type: 'error', message: 'Realtime provider refused the session.' });
    expect(failed.owner.getSnapshot()).toMatchObject({ phase: 'failed', message: 'Realtime provider refused the session.' });
    const closed = await readyCall();
    closed.gateway.emit({ type: 'close', reason: 'completed' });
    expect(closed.owner.getSnapshot()).toMatchObject({ phase: 'ended', message: 'OpenClaw ended the call.' });
    expect(closed.gateway.pending('talk.session.close')).toHaveLength(0);
    const interrupted = await readyCall();
    interrupted.microphone.emit({ type: 'interruption', phase: 'began' });
    await flush();
    await interrupted.gateway.answer('talk.session.close');
    expect(interrupted.owner.getSnapshot().message).toContain('phone call');
  });

  it('dismisses only a finished call', async () => {
    const { owner, gateway } = await readyCall();
    owner.dismiss();
    expect(owner.getSnapshot().phase).toBe('listening');
    const ending = owner.end();
    owner.dismiss();
    expect(owner.getSnapshot().phase).toBe('ending');
    await gateway.answer('talk.session.close');
    await ending;
    owner.dismiss();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'idle', sessionKey: null });
  });
});

describe('VoiceCallOwner relay transitions', () => {
  async function timedOutStart() {
    const parts = setup();
    const started = parts.owner.start(KEY, 'Example');
    await flush();
    const create = parts.gateway.first('talk.session.create');
    parts.timers.fire(CREATE_TIMEOUT_MS);
    await started;
    return { ...parts, create };
  }
  /** Ends a ready call whose original close goes unanswered, as when the Gateway is still draining the relay. */
  async function endWithUnansweredClose() {
    const parts = await readyCall();
    const ending = parts.owner.end();
    await flush();
    const close = parts.gateway.first('talk.session.close');
    expect(close.timeoutMs).toBe(CLOSE_TIMEOUT_MS);
    parts.gateway.requests.splice(parts.gateway.requests.indexOf(close), 1);
    close.reject(unknownOutcome('talk.session.close timed out'));
    parts.timers.fire(CLOSE_TIMEOUT_MS);
    await ending;
    return { ...parts, close };
  }
  const take = (gateway: ReturnType<typeof fakeTransport>, method: string) => {
    const request = gateway.first(method);
    gateway.requests.splice(gateway.requests.indexOf(request), 1);
    return request;
  };

  it('a new call waits for an earlier create that outlived its UI deadline, and closes its relay first', async () => {
    const { owner, gateway, create } = await timedOutStart();
    const next = owner.start(OTHER, 'Other');
    await flush();
    expect(gateway.pending('talk.session.create')).toEqual([create]);
    take(gateway, 'talk.session.create').resolve(CREATED);
    await flush();
    expect(gateway.first('talk.session.close').params).toEqual({ sessionId: RELAY, disposition: 'detach' });
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    await gateway.answer('talk.session.close');
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
  });

  it('a retry told "Unknown Talk session" marks the relay draining, which admits the next call beside it', async () => {
    const { owner, gateway, timers } = await endWithUnansweredClose();
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    // The retry finds the relay already out of lookup: it is closing and streams nothing more.
    take(gateway, 'talk.session.close').reject(refusal('Error: Unknown Talk session', 'UNAVAILABLE'));
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
    expect(owner.getSnapshot().reconnectSuggested).toBe(false);
  });

  it('a late "Unknown Talk session" refusal of the original close marks it draining and retracts Reconnect', async () => {
    const { owner, gateway, timers, close } = await endWithUnansweredClose();
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    take(gateway, 'talk.session.close').reject(refusal('Realtime relay close failed', 'UNAVAILABLE'));
    await next;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', reconnectSuggested: true });
    // The original close's refusal arrives on the wire after its deadline.
    close.late?.({ ok: false, code: 'UNAVAILABLE', message: 'Error: Unknown Talk session' });
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ reconnectSuggested: false, message: PREVIOUS_CALL_CLOSED, restartOffered: true });
  });

  it('sends the create as soon as a late refusal makes it admissible, before the close retry is answered', async () => {
    const { owner, gateway, timers, close } = await endWithUnansweredClose();
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    const retry = gateway.first('talk.session.close');
    close.late?.({ ok: false, code: 'UNAVAILABLE', message: 'Error: Unknown Talk session' });
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    expect(gateway.pending('talk.session.close')).toContain(retry);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
  });

  it('counts only the exact "Unknown Talk session" answer as draining, not a wrapped cause', async () => {
    const { owner, gateway, timers } = await endWithUnansweredClose();
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    take(gateway, 'talk.session.close').reject(refusal('Realtime relay close failed: Error: Unknown Talk session', 'UNAVAILABLE'));
    await next;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: PREVIOUS_CALL_CLOSING, reconnectSuggested: true });
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
  });

  it('a late success of an earlier close frees the room a capacity refusal found missing, so no reconnect is needed', async () => {
    const { owner, gateway, timers, close } = await endWithUnansweredClose();
    const second = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    take(gateway, 'talk.session.close').reject(refusal('Unknown Talk session', 'UNAVAILABLE'));
    await flush();
    take(gateway, 'talk.session.create').reject(noCapacity());
    await second;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: GATEWAY_FULL, reconnectSuggested: true });
    close.late?.({ ok: true, payload: { ok: true } });
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ reconnectSuggested: false, message: PREVIOUS_CALL_CLOSED, restartOffered: true });
  });

  it('a fresh start the Gateway has no room for offers the reconnect-first restart in its own thread, and a later start still asks', async () => {
    const { owner, gateway } = await readyCallWithout();
    gateway.emit({ type: 'close', reason: 'completed' });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const next = owner.start(OTHER, 'Other');
      await flush();
      expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
      take(gateway, 'talk.session.create').reject(noCapacity());
      await next;
      expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', sessionKey: OTHER, message: GATEWAY_FULL, reconnectSuggested: true, restartOffered: true });
      expect(owner.reconnectStillNeeded()).toBe(true);
    }
    expect(voiceUplinkSnapshot().calls[0]!.outcome).toEqual({ kind: 'failed', category: 'no-capacity' });
    const next = owner.start(OTHER, 'Other');
    await flush();
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'connecting', reconnectSuggested: false, restartOffered: false });
  });

  it('moves a call to another thread after several Gateway closes, offering the restart there when there is no room', async () => {
    const { owner, gateway } = await readyCallWithout();
    for (const relay of ['relay-2', 'relay-3']) {
      gateway.emit({ type: 'close', reason: 'completed' }, relay === 'relay-2' ? RELAY : 'relay-2');
      const again = owner.start(KEY, 'Example');
      await flush();
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: relay });
      await again;
      gateway.emit({ type: 'ready' }, relay);
      await flush();
    }
    const moved = owner.start(OTHER, 'Other');
    await flush();
    // The live relay's own close still has to be confirmed before anything is created beside it.
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    expect(gateway.first('talk.session.close').params.sessionId).toBe('relay-3');
    await gateway.answer('talk.session.close');
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    take(gateway, 'talk.session.create').reject(noCapacity());
    await moved;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', sessionKey: OTHER, message: GATEWAY_FULL, restartOffered: true });
  });

  it('an unconfirmed app close still blocks a create, whatever the Gateway closed itself', async () => {
    const { owner, gateway, timers } = await readyCallWithout();
    gateway.emit({ type: 'close', reason: 'completed' });
    const second = owner.start(KEY, 'Example');
    await flush();
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await second;
    gateway.emit({ type: 'ready' }, 'relay-2');
    await flush();
    const ending = owner.end();
    await flush();
    take(gateway, 'talk.session.close').reject(unknownOutcome('talk.session.close timed out'));
    timers.fire(CLOSE_TIMEOUT_MS);
    await ending;
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    expect(gateway.first('talk.session.close').params.sessionId).toBe('relay-2');
    take(gateway, 'talk.session.close').reject(refusal('Realtime relay close failed', 'UNAVAILABLE'));
    await next;
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: PREVIOUS_CALL_CLOSING, reconnectSuggested: true });
  });

  it('a capacity refusal without its code, as older Gateways send, fails the call plainly, and a later retry can create', async () => {
    const { owner, gateway } = await readyCall();
    gateway.emit({ type: 'close', reason: 'completed' });
    const next = owner.start(OTHER, 'Other');
    await flush();
    take(gateway, 'talk.session.create').reject(refusal('Too many active realtime sessions for this connection', 'UNAVAILABLE'));
    await next;
    expect(owner.getSnapshot().phase).toBe('failed');
    const retry = owner.start(OTHER, 'Other');
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await retry;
  });

  it('a retry that still finds the relay and succeeds confirms the close', async () => {
    const { owner, gateway, timers } = await endWithUnansweredClose();
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    await gateway.answer('talk.session.close');
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
  });

  it('the session.closed talk event alone is not confirmation: the relay may still be draining', async () => {
    const { owner, gateway, timers } = await endWithUnansweredClose();
    gateway.emit({ type: 'close', reason: 'completed', talkEvent: { type: 'session.closed', final: true } });
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    take(gateway, 'talk.session.close').reject(unknownOutcome('talk.session.close timed out'));
    timers.fire(CONTROL_RETRY_WAIT);
    await next;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', reconnectSuggested: true });
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
  });

  it('an earlier create whose late slot expired keeps the guard closed and offers Reconnect; retiring the connection admits', async () => {
    const { owner, gateway, create, timers } = await timedOutStart();
    gateway.requests.splice(gateway.requests.indexOf(create), 1);
    create.reject(unknownOutcome('talk.session.create timed out'));
    // The late slot expires: nothing will ever answer for that create.
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const next = owner.start(OTHER, 'Other');
      await flush();
      timers.fire(ADMISSION_WAIT_MS);
      await next;
      expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: PREVIOUS_CALL_CLOSING, reconnectSuggested: true });
      expect(gateway.pending('talk.session.create')).toHaveLength(0);
    }
    // Reconnect retires the connection the relay belonged to.
    gateway.state.revision = 2;
    const reconnected = owner.start(OTHER, 'Other');
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await reconnected;
  });

  it.each([['error'], ['disconnected']] as const)('a socket %s at the same revision disposes the guard by itself', async status => {
    const { owner, gateway, create } = await timedOutStart();
    gateway.requests.splice(gateway.requests.indexOf(create), 1);
    create.reject(unknownOutcome('talk.session.create timed out'));
    gateway.state.status = status;
    owner.observe({ threadPresent: () => true });
    // The revision never changes here: disposal comes from the socket being retired.
    gateway.state.status = 'connected';
    expect(gateway.state.revision).toBe(1);
    const next = owner.start(OTHER, 'Other');
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
  });

  it('closes the Gateway starts never block another call on their own, and a replaced connection clears a capacity refusal', async () => {
    const { owner, gateway } = await readyCallWithout();
    // The relay is still subscribed when OpenClaw ends it (TTL, provider close or a relay error).
    gateway.emit({ type: 'close', reason: 'completed', talkEvent: { type: 'session.closed', payload: { reason: 'completed' }, final: true } });
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', message: 'OpenClaw ended the call.' });
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
    for (const relay of ['relay-2', 'relay-3']) {
      const next = owner.start(OTHER, 'Other');
      await flush();
      expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: relay });
      await next;
      gateway.emit({ type: 'ready' }, relay);
      await flush();
      gateway.emit({ type: 'close', reason: 'completed' }, relay);
    }
    const refused = owner.start(KEY, 'Example');
    await flush();
    take(gateway, 'talk.session.create').reject(noCapacity());
    await refused;
    expect(owner.reconnectStillNeeded()).toBe(true);
    gateway.state.revision = 2;
    owner.observe({ threadPresent: () => true });
    expect(owner.getSnapshot()).toMatchObject({ reconnectSuggested: false, message: PREVIOUS_CALL_CLOSED, restartOffered: true });
    expect(owner.reconnectStillNeeded()).toBe(false);
  });

  it('a close the Gateway starts before ready counts as draining the same way', async () => {
    const { owner, gateway } = setup();
    const started = owner.start(KEY, 'Example');
    await flush();
    await gateway.answer('talk.session.create', CREATED);
    await started;
    gateway.emit({ type: 'close', reason: 'error' });
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: 'Live Voice closed before it was ready.' });
    const next = owner.start(OTHER, 'Other');
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
  });

  it('a relay error the Gateway ends itself leaves the next call startable (1 Dec 12:36 field case)', async () => {
    const { owner, gateway } = await readyCallWithout();
    // OpenClaw sends the error, closes the relay and forgets it, so the app's close is told it is unknown.
    gateway.emit({ type: 'error', message: 'OpenClaw could not confirm that input. It was not sent again; check the conversation before retrying.' });
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', reconnectSuggested: false });
    take(gateway, 'talk.session.close').reject(refusal('Unknown Talk session', 'UNAVAILABLE'));
    await flush();
    const next = owner.start(KEY, 'Example');
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(KEY);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
    expect(owner.getSnapshot()).toMatchObject({ reconnectSuggested: false });
  });

  it.each([0, 1, 2, 3, 4, 5, 6, 8, 12])('a close confirmed around the admission decision (+%i ticks) never leaves a stale Reconnect', async ticks => {
    const { owner, gateway, timers, close } = await endWithUnansweredClose();
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    const retry = take(gateway, 'talk.session.close');
    // The retry is refused; the original close's success lands while the start is deciding.
    retry.reject(refusal('Unknown Talk session', 'UNAVAILABLE'));
    for (let tick = 0; tick < ticks; tick += 1) await Promise.resolve();
    close.late?.({ ok: true, payload: { ok: true } });
    await flush();
    const created = gateway.pending('talk.session.create').length > 0;
    expect(created || owner.getSnapshot().reconnectSuggested === false).toBe(true);
    if (created) await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
    expect(created || owner.getSnapshot().reconnectSuggested === false).toBe(true);
  });

  it.each([['at once', 'immediate'], ['after its UI deadline', 'followed'], ['after its RPC deadline', 'late']] as const)('a successful create with no relay id %s keeps the guard closed until the connection retires', async (_label, path) => {
    const { owner, gateway, timers } = setup();
    const started = owner.start(KEY, 'Example');
    await flush();
    const create = take(gateway, 'talk.session.create');
    if (path === 'immediate') create.resolve({ audio: AUDIO });
    else {
      timers.fire(CREATE_TIMEOUT_MS);
      if (path === 'followed') create.resolve({ audio: AUDIO });
      else { create.reject(unknownOutcome('talk.session.create timed out')); await flush(); create.late?.({ ok: true, payload: { audio: AUDIO } }); }
    }
    await started;
    await flush();
    expect(owner.getSnapshot().phase).toBe('failed');
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await next;
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: PREVIOUS_CALL_CLOSING, reconnectSuggested: true });
    gateway.state.revision = 2;
    const reconnected = owner.start(OTHER, 'Other');
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await reconnected;
  });

  it('retracts Reconnect when the blockage clears on its own, and the action then does nothing', async () => {
    const { owner, gateway, timers, close } = await endWithUnansweredClose();
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(ADMISSION_WAIT_MS);
    await flush();
    take(gateway, 'talk.session.close').reject(refusal('Realtime relay close failed', 'UNAVAILABLE'));
    await next;
    expect(owner.getSnapshot().reconnectSuggested).toBe(true);
    expect(owner.reconnectStillNeeded()).toBe(true);
    // The original close's success lands after the failure was shown.
    close.late?.({ ok: true, payload: { ok: true } });
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', reconnectSuggested: false, message: PREVIOUS_CALL_CLOSED, restartOffered: true });
    expect(owner.reconnectStillNeeded()).toBe(false);
  });

  it('retracts Reconnect when the connection retires by other means', async () => {
    const { owner, gateway } = await readyCall();
    gateway.emit({ type: 'close', reason: 'completed' });
    const second = owner.start(OTHER, 'Other');
    await flush();
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await second;
    gateway.emit({ type: 'close', reason: 'completed' }, 'relay-2');
    const third = owner.start(KEY, 'Example');
    await flush();
    take(gateway, 'talk.session.create').reject(noCapacity());
    await third;
    expect(owner.getSnapshot().reconnectSuggested).toBe(true);
    gateway.state.status = 'error';
    expect(owner.reconnectStillNeeded()).toBe(false);
    expect(owner.getSnapshot().reconnectSuggested).toBe(false);
  });

  it('a late definitive refusal of the earlier create admits the next one', async () => {
    const { owner, gateway, create } = await timedOutStart();
    gateway.requests.splice(gateway.requests.indexOf(create), 1);
    create.reject(unknownOutcome('talk.session.create timed out'));
    const next = owner.start(OTHER, 'Other');
    await flush();
    create.late?.({ ok: false });
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(OTHER);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
  });

  it('a retired connection is terminal evidence: its unresolved create no longer blocks', async () => {
    const { owner, gateway } = await timedOutStart();
    gateway.state.revision = 2;
    const next = owner.start(OTHER, 'Other');
    await flush();
    expect(gateway.pending('talk.session.create').map(request => request.params.sessionKey)).toEqual([KEY, OTHER]);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-old' });
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
  });

  it('rechecks connection authority immediately before sending create', async () => {
    const { owner, gateway } = await readyCall();
    void owner.end();
    const next = owner.start(OTHER, 'Other');
    await flush();
    gateway.state.connected = false;
    await gateway.answer('talk.session.close');
    await next;
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
  });
});

describe('VoiceCallOwner audio', () => {
  it('appends microphone frames with integer timestamps and drops audio past the 3 s budget once', async () => {
    const { owner, gateway, microphone } = await readyCall();
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 40.6, rms: 0.1 });
    expect(gateway.first('talk.session.appendAudio').params).toEqual({ sessionId: RELAY, audioBase64: 'AAAA', timestamp: 41 });
    microphone.emit({ type: 'frame', audioBase64: 'A'.repeat(192_000), timestampMs: 80, rms: 0.1 });
    expect(owner.getSnapshot().notice).toBe('Audio fell behind. Repeat the last part.');
    expect(gateway.pending('talk.session.appendAudio')).toHaveLength(1);
    await gateway.answer('talk.session.appendAudio');
    expect(owner.getSnapshot().notice).toContain('caught up');
    expect(owner.getLevel()).toBe(0.4);
  });

  it('without a rejoin budget, ends the call when an append is refused or unanswered', async () => {
    const { owner, gateway, microphone } = await readyCallWithout();
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0 });
    const append = gateway.first('talk.session.appendAudio');
    expect(append.timeoutMs).toBe(30_000);
    append.reject(new Error('talk.session.appendAudio timed out'));
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: 'The voice connection stopped responding, so the call ended.' });
  });

  it('acknowledges a mark only after the audio queued before it has played', async () => {
    const { owner, gateway, microphone } = await readyCall();
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'mark', markName: 'm1' });
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'mark', markName: 'm2' });
    expect(owner.getSnapshot().phase).toBe('replying');
    expect(plays(microphone.calls)).toEqual(['play:AAAA@0.1', 'play:BBBB@0.2']);
    microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: 1 });
    expect(gateway.pending('talk.session.acknowledgeMark').map(request => request.params.markName)).toEqual(['m1']);
    expect(owner.getSnapshot().phase).toBe('replying');
    microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: 2 });
    expect(gateway.pending('talk.session.acknowledgeMark').map(request => request.params.markName)).toEqual(['m1', 'm2']);
    expect(owner.getSnapshot().phase).toBe('listening');
    gateway.emit({ type: 'mark', markName: 'm3' });
    expect(gateway.pending('talk.session.acknowledgeMark')).toHaveLength(3);
  });

  it('a late completion from flushed audio never acknowledges a newer turn mark', async () => {
    const { gateway, microphone } = await readyCall();
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't2' } });
    gateway.emit({ type: 'mark', markName: 'm2' });
    expect(plays(microphone.calls)).toEqual(['play:AAAA@0.1', 'flush@1', 'play:BBBB@1.2']);
    microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: 1 });
    expect(gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
    microphone.emit({ type: 'played', epoch: 1, generation: 1, sequence: 2 });
    expect(gateway.pending('talk.session.acknowledgeMark').map(request => request.params.markName)).toEqual(['m2']);
  });

  it('clears the matching turn, keeps the microphone open while replying, and never cancels output itself', async () => {
    const { owner, gateway, microphone } = await readyCall();
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'mark', markName: 'm1' });
    gateway.emit({ type: 'clear', talkEvent: { turnId: 't0' } });
    expect(owner.getSnapshot().phase).toBe('replying');
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0.2 });
    expect(gateway.pending('talk.session.appendAudio')).toHaveLength(1);
    gateway.emit({ type: 'clear', talkEvent: { type: 'turn.cancelled', turnId: 't1' } });
    expect(owner.getSnapshot().phase).toBe('listening');
    expect(gateway.first('talk.session.acknowledgeMark').params.markName).toBe('m1');
    expect(gateway.pending('talk.session.cancelOutput')).toHaveLength(0);
  });

  it('ends the turn on an audio overflow without acknowledging marks for unheard audio', async () => {
    const { owner, gateway, microphone } = await readyCall();
    for (let index = 0; index < MAX_QUEUED_PLAYBACK_CHUNKS; index += 1) gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'mark', markName: 'm0' });
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', notice: expect.stringMatching(/overflowed/u) });
    expect(microphone.calls.at(-1)).toBe('flush@1');
    expect(gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
    // A late completion of the flushed audio acknowledges nothing either.
    microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: MAX_QUEUED_PLAYBACK_CHUNKS });
    expect(gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
    // The rest of the cut-short reply stays silent; the next turn plays.
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    expect(microphone.calls.at(-1)).toBe('flush@1');
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't2' } });
    expect(microphone.calls.at(-1)).toMatch(/^play:BBBB@1\./u);
  });

  it('ends the turn when pending marks overflow, acknowledging none of them', async () => {
    const { owner, gateway, microphone } = await readyCall();
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    for (let index = 0; index <= MAX_PENDING_MARKS; index += 1) gateway.emit({ type: 'mark', markName: `m${index}` });
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', notice: expect.stringMatching(/overflowed/u) });
    expect(microphone.calls.at(-1)).toBe('flush@1');
    expect(gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
  });

  it('never acknowledges a mark of an overflowed turn that arrives after the overflow, until a boundary', async () => {
    const { gateway, microphone } = await readyCall();
    for (let index = 0; index <= MAX_QUEUED_PLAYBACK_CHUNKS; index += 1) gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    // Another chunk of the overflowed turn is dropped, then its mark arrives with nothing queued.
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'mark', markName: 'm-after-overflow' });
    expect(gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
    // A provider clear for that turn is a boundary.
    gateway.emit({ type: 'clear', talkEvent: { type: 'turn.cancelled', turnId: 't1' } });
    gateway.emit({ type: 'mark', markName: 'm-after-clear' });
    expect(gateway.pending('talk.session.acknowledgeMark').map(request => request.params.markName)).toEqual(['m-after-clear']);
    expect(plays(microphone.calls).filter(call => call.startsWith('play:')).length).toBe(MAX_QUEUED_PLAYBACK_CHUNKS);
  });

  it('a new turn ends the overflow interruption', async () => {
    const { gateway, microphone } = await readyCall();
    for (let index = 0; index <= MAX_QUEUED_PLAYBACK_CHUNKS; index += 1) gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'mark', markName: 'm1' });
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't2' } });
    gateway.emit({ type: 'mark', markName: 'm2' });
    microphone.emit({ type: 'played', epoch: 1, generation: 1, sequence: MAX_QUEUED_PLAYBACK_CHUNKS + 1 });
    expect(gateway.pending('talk.session.acknowledgeMark').map(request => request.params.markName)).toEqual(['m2']);
  });

  it('never acknowledges marks of a turn whose queued audio an engine rebuild lost, until a new turn', async () => {
    const { gateway, microphone } = await readyCall();
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    microphone.emit({ type: 'engine', kind: 'restarted' });
    gateway.emit({ type: 'mark', markName: 'm-after-rebuild' });
    // Later audio of the same turn still plays, but its marks stay unacknowledged.
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'mark', markName: 'm-same-turn' });
    microphone.emit({ type: 'played', epoch: 1, generation: 1, sequence: 2 });
    expect(plays(microphone.calls)).toEqual(['play:AAAA@0.1', 'flush@1', 'play:AAAA@1.2']);
    expect(gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't2' } });
    gateway.emit({ type: 'mark', markName: 'm-next-turn' });
    expect(plays(microphone.calls).at(-1)).toBe('play:BBBB@1.3');
    microphone.emit({ type: 'played', epoch: 1, generation: 1, sequence: 3 });
    expect(gateway.pending('talk.session.acknowledgeMark').map(request => request.params.markName)).toEqual(['m-next-turn']);
  });

  it('a continuous GPT-Live call keeps its voice after reply audio overflows (11 Dec iPhone: silent for the rest of the call)', async () => {
    const { owner, gateway, microphone } = await readyCall();
    const call = { turnId: 'call-turn' };
    const speak = (count: number, audioBase64 = SPEECH_REPLY_CHUNK) => { for (let index = 0; index < count; index += 1) gateway.emit({ type: 'audio', audioBase64, talkEvent: call }); };
    const played = () => plays(microphone.calls).filter(entry => entry.startsWith('play:')).length;
    // Playback lags while the stream keeps coming, all under the call's one turn id.
    speak(MAX_QUEUED_PLAYBACK_CHUNKS + 1);
    expect(owner.getSnapshot().notice).toMatch(/overflowed/u);
    const atOverflow = played();
    speak(50);
    expect(played()).toBe(atOverflow);
    // The provider's barge-in clear carries the same turn id; the reply after it is heard.
    gateway.emit({ type: 'clear', talkEvent: { type: 'output.audio.done', turnId: 'call-turn' } });
    speak(5);
    expect(played()).toBe(atOverflow + 5);
    expect(owner.getSnapshot().phase).toBe('replying');
    // A second overflow with no clear recovers at the stream's next pause.
    speak(MAX_QUEUED_PLAYBACK_CHUNKS);
    const second = played();
    speak(40, SILENT_REPLY_CHUNK);
    speak(5);
    expect(played()).toBeGreaterThan(second);
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ replyOverflows: 2, replyRecoveries: 2 });
    expect(voiceUplinkText(voiceUplinkSnapshot())).toContain('overflows=2 recovered=2');
  });

  it('the end of a response\'s audio lets the next response of a cut-short turn play', async () => {
    const { gateway, microphone } = await readyCall();
    for (let index = 0; index <= MAX_QUEUED_PLAYBACK_CHUNKS; index += 1) gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'audioDone' });
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't1' } });
    expect(plays(microphone.calls).at(-1)).toMatch(/^play:BBBB@1\./u);
  });

  it('retires a relay straight from the transport when its socket retires, even with no UI status update (the app in the background)', async () => {
    const { owner, gateway, microphone } = await readyCall();
    const stop = owner.watchConnection();
    gateway.state.status = 'disconnected';
    [...gateway.retiredListeners].forEach(listener => listener());
    // The call rejoins, so the microphone keeps running and the app keeps its background audio.
    expect(owner.getSnapshot()).toMatchObject({ phase: 'rejoining' });
    expect(microphone.calls).not.toContain('stop');
    stop();
    expect(gateway.retiredListeners.size).toBe(0);
  });

  it('ignores a socket retirement that leaves its connection authority intact', async () => {
    const { owner, gateway } = await readyCall();
    const stop = owner.watchConnection();
    [...gateway.retiredListeners].forEach(listener => listener());
    expect(owner.getSnapshot().phase).toBe('listening');
    stop();
  });

  it('plays the ready cue once captured audio gets through, without leaving listening', async () => {
    const gateway = fakeTransport(), microphone = fakeAudio('granted'), timers = manualTimers();
    const owner = new VoiceCallOwner(gateway.transport, microphone.audio, timers.api, { ready: 'Q1VF' });
    const started = owner.start(KEY, 'Example');
    await flush();
    await gateway.answer('talk.session.create', CREATED);
    await started;
    expect(plays(microphone.calls)).toEqual([]);
    gateway.emit({ type: 'ready' });
    await flush();
    expect(plays(microphone.calls)).toEqual([]);
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0 });
    await gateway.answer('talk.session.appendAudio');
    timers.fire(CUE_SETTLE_MS);
    expect(plays(microphone.calls)).toEqual(['play:Q1VF@0.1']);
    expect(owner.getSnapshot().phase).toBe('listening');
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    expect(plays(microphone.calls)).toEqual(['play:Q1VF@0.1', 'play:AAAA@0.2']);
  });

  describe('playback watchdog', () => {
    async function clockedCall() {
      const clock = { t: 0 };
      const gateway = fakeTransport(), microphone = fakeAudio('granted'), timers = manualTimers();
      const owner = new VoiceCallOwner(gateway.transport, microphone.audio, { ...timers.api, now: () => clock.t });
      const started = owner.start(KEY, 'Example');
      await flush();
      await gateway.answer('talk.session.create', CREATED);
      await started;
      gateway.emit({ type: 'ready' });
      await flush();
      const tick = (ms = 1_000) => { clock.t += ms; timers.fire(1_000); };
      return { owner, gateway, microphone, clock, tick };
    }
    const tagOf = (call: string) => { const [generation, sequence] = call.slice(call.lastIndexOf('@') + 1).split('.').map(Number); return { generation: generation!, sequence: sequence! }; };

    it('leaves audio that keeps playing alone, however long the reply', async () => {
      const { owner, gateway, microphone, tick } = await clockedCall();
      for (let second = 0; second < 12; second += 1) {
        gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't1' } });
        const last = microphone.calls.filter(call => call.startsWith('play:')).at(-1)!;
        tick();
        microphone.emit({ type: 'played', epoch: 1, ...tagOf(last) });
      }
      expect(owner.getSnapshot().notice).toBe('');
      expect(microphone.calls.filter(call => call.startsWith('flush@'))).toEqual([]);
    });

    it('resets reply audio that plays nothing past its length plus the window on two checks, re-acknowledging the last rebuild, and keeps the turn audible afterwards', async () => {
      const { owner, gateway, microphone, tick } = await clockedCall();
      microphone.emit({ type: 'engine', kind: 'restarted', restartId: 7 });
      gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't1' } });
      expect(owner.getSnapshot().phase).toBe('replying');
      for (let check = 0; check < Math.ceil(PLAYBACK_STALL_MS / 1_000); check += 1) tick();
      expect(owner.getSnapshot().notice).toBe(''); // first overdue check only
      const before = microphone.calls.length;
      tick(); tick();
      expect(microphone.calls.slice(before)).toContain('ack:7');
      expect(microphone.calls.slice(before).some(call => call.startsWith('flush@'))).toBe(true);
      expect(owner.getSnapshot()).toMatchObject({ notice: 'Reply audio stalled, so Live Voice reset playback.' });
      expect(owner.getSnapshot().phase).not.toBe('replying');
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ playbackResets: 1, cueResets: 0 });
      // Later audio of the same turn is still enqueued, with a fresh generation and sequence.
      const lastBefore = plays(microphone.calls).filter(call => call.startsWith('play:')).at(-1)!;
      gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't1' } });
      const lastAfter = plays(microphone.calls).filter(call => call.startsWith('play:')).at(-1)!;
      expect(lastAfter).not.toBe(lastBefore);
      expect(tagOf(lastAfter).generation).toBeGreaterThan(tagOf(lastBefore).generation);
    });

    it('starts afresh after a clear, so new audio is never flushed on the old clock', async () => {
      const { owner, gateway, tick } = await clockedCall();
      gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't1' } });
      tick(); tick(); tick();
      gateway.emit({ type: 'clear', talkEvent: { turnId: 't1' } });
      gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't2' } });
      tick(); tick();
      expect(owner.getSnapshot().notice).toBe('');
    });

    it('never carries an overdue check across progress or a clear into the next wait', async () => {
      const { owner, gateway, microphone, clock, tick } = await clockedCall();
      gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't1' } });
      for (let check = 0; check < 4; check += 1) tick(); // one overdue check so far
      gateway.emit({ type: 'clear', talkEvent: { turnId: 't1' } });
      gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't2' } });
      clock.t += 5_000; tick(); // a late callback, already overdue on the new wait
      expect(owner.getSnapshot().notice).toBe('');
      expect(microphone.calls.filter(call => call.startsWith('flush@'))).toHaveLength(1); // only the clear's
    });

    it('allows a long head chunk its own length, and resets a cue left unplayed silently', async () => {
      const long = 'A'.repeat(Math.ceil(24_000 * 2 * 6 / 3) * 4); // about 6 s of PCM16
      const { owner, gateway, tick } = await clockedCall();
      gateway.emit({ type: 'audio', audioBase64: long, talkEvent: { turnId: 't1' } });
      for (let check = 0; check < 9; check += 1) tick();
      expect(owner.getSnapshot().notice).toBe('');
      // A ready cue that never plays is cleared without a notice and counted apart.
      const clock = { t: 0 };
      const cueGateway = fakeTransport(), cueAudio = fakeAudio('granted'), cueTimers = manualTimers();
      const cueOwner = new VoiceCallOwner(cueGateway.transport, cueAudio.audio, { ...cueTimers.api, now: () => clock.t }, { ready: 'Q1VF' });
      const started = cueOwner.start(KEY, 'Example');
      await flush(); await cueGateway.answer('talk.session.create', CREATED); await started;
      cueGateway.emit({ type: 'ready' }); await flush();
      cueAudio.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0 });
      await cueGateway.answer('talk.session.appendAudio');
      cueTimers.fire(CUE_SETTLE_MS);
      expect(plays(cueAudio.calls)).toEqual(['play:Q1VF@0.1']);
      for (let check = 0; check < 6; check += 1) { clock.t += 1_000; cueTimers.fire(1_000); }
      expect(cueOwner.getSnapshot().notice).toBe('');
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ cueResets: 1, playbackResets: 0 });
    });

    it('ends the call when playback never resumes after repeated resets', async () => {
      const { owner, gateway, tick } = await clockedCall();
      for (let reset = 0; reset < 3; reset += 1) {
        gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: `t${reset}` } });
        for (let check = 0; check < 6; check += 1) tick();
      }
      expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: 'Reply audio stopped playing, so the call ended. Start it again to continue.' });
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ outcome: { kind: 'failed', category: 'playback-stalled' }, outcomePhase: 'replying' });
    });
  });

  it('tells the uplink ledger when capture starts and when the engine rebuilds', async () => {
    const captureStarted = vi.spyOn(VoiceUplinkCall.prototype, 'captureStarted');
    const { microphone } = await readyCall();
    expect(captureStarted).toHaveBeenCalledTimes(1);
    captureStarted.mockRestore();
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ endedAt: null, firstFrameMs: null, restarts: 0 });
    microphone.emit({ type: 'engine', kind: 'restarted' });
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ restarts: 1 });
  });

  it('records the consult signals of the call\'s own thread and the phases it showed in the uplink ledger', async () => {
    const { gateway } = await readyCall();
    const consults = (signal: ConsultRunSignal) => [...gateway.consultListeners].forEach(listener => listener(signal));
    consults({ runId: 'talk-realtime-relay-consult-1', sessionKey: OTHER, kind: 'start' });
    consults({ runId: 'talk-realtime-relay-consult-2', sessionKey: KEY, kind: 'start' });
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ consultStarts: 1, consultEnds: 0 });
    consults({ runId: 'talk-realtime-relay-consult-2', sessionKey: KEY, kind: 'end', recovered: true });
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ consultStarts: 1, consultEnds: 0, consultRecovered: 1 });
  });

  it('acknowledges an engine rebuild by its id after retiring its own queue, and not for a binary without ids', async () => {
    const { gateway, microphone } = await readyCall();
    microphone.emit({ type: 'engine', kind: 'restarted' });
    expect(microphone.calls.filter(call => call.startsWith('ack:'))).toEqual([]);
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    microphone.emit({ type: 'engine', kind: 'restarted', restartId: 4 });
    const after = microphone.calls.slice(microphone.calls.indexOf('play:AAAA@1.1') + 1);
    expect(after).toEqual(['flush@2', 'ack:4']); // retire first, then reopen native playback
  });

  it('retires queued audio when the engine restarts and on a native overflow', async () => {
    const { owner, gateway, microphone } = await readyCall();
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    gateway.emit({ type: 'mark', markName: 'm1' });
    microphone.emit({ type: 'engine', kind: 'restarted' });
    expect(owner.getSnapshot().phase).toBe('listening');
    expect(gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't2' } });
    // The rebuild kept the interrupted turn, so the new turn replaced it under the next generation.
    expect(plays(microphone.calls).at(-1)).toBe('play:BBBB@2.2');
    microphone.emit({ type: 'playback-overflow', epoch: 1, generation: 2 });
    expect(owner.getSnapshot().notice).toMatch(/overflowed/u);
  });

  it('plays the next call after a stop, under a new epoch, and ignores the previous call completions', async () => {
    const { owner, gateway, microphone } = await readyCall();
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    const ending = owner.end();
    await gateway.answer('talk.session.close');
    await ending;
    const started = owner.start(KEY, 'Example');
    await flush();
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await started;
    gateway.emit({ type: 'ready' }, 'relay-2');
    await flush();
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't1' } }, 'relay-2');
    gateway.emit({ type: 'mark', markName: 'm-next' }, 'relay-2');
    // The second call restarts at generation 0 under its own epoch.
    expect(plays(microphone.calls).at(-1)).toBe('play:BBBB@0.1');
    expect(microphone.epochs.slice(0, 2)).toEqual([1, 1]);
    expect(microphone.epochs.slice(-2)).toEqual([2, 2]);
    // A completion still arriving from the first call is not the second call's audio.
    microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: 1 });
    expect(owner.getSnapshot().phase).toBe('replying');
    expect(gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
    microphone.emit({ type: 'played', epoch: 2, generation: 0, sequence: 1 });
    expect(owner.getSnapshot().phase).toBe('listening');
    expect(gateway.first('talk.session.acknowledgeMark').params).toEqual({ sessionId: 'relay-2', markName: 'm-next' });
  });

  it('shows live captions from deltas and moves to thinking after the user finishes', async () => {
    const { owner, gateway } = await readyCall();
    gateway.emit({ type: 'transcript', role: 'user', text: 'What ', final: false });
    gateway.emit({ type: 'transcript', role: 'user', text: 'time is it', final: false });
    expect(owner.getSnapshot().user).toEqual({ text: 'What time is it', final: false });
    gateway.emit({ type: 'transcript', role: 'user', text: 'What time is it?', final: true });
    expect(owner.getSnapshot()).toMatchObject({ phase: 'thinking', user: { text: 'What time is it?', final: true } });
    gateway.emit({ type: 'transcript', role: 'assistant', text: 'Checking.', final: false });
    expect(owner.getSnapshot().assistant.text).toBe('Checking.');
    gateway.emit({ type: 'transcript', role: 'user', text: 'And', final: false });
    expect(owner.getSnapshot().assistant.text).toBe('');
  });

  it('routes only events for its own relay and ignores malformed payloads', async () => {
    const { owner, gateway, microphone } = await readyCall();
    for (const listener of gateway.talkListeners) {
      listener({ relaySessionId: 'relay-other', type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
      listener({ type: 'audio', audioBase64: 'AAAA' });
      listener('not an object');
    }
    expect(plays(microphone.calls)).toEqual([]);
    expect(owner.getSnapshot().phase).toBe('listening');
  });
});

describe('VoiceCallOwner reply phase', () => {
  const SILENT = SILENT_REPLY_CHUNK, SPEECH = SPEECH_REPLY_CHUNK;
  const reply = (gateway: ReturnType<typeof fakeTransport>, audio: string, turnId = 't1') => gateway.emit({ type: 'audio', audioBase64: audio, talkEvent: { turnId } });
  const phases = (owner: VoiceCallOwner) => { const seen: string[] = []; owner.subscribe(() => seen.push(owner.getSnapshot().phase)); return seen; };

  it('a continuous silent stream keeps the call listening and notifies nobody', async () => {
    const { owner, gateway, microphone } = await readyCall();
    const seen = phases(owner);
    for (let index = 1; index <= 100; index += 1) { reply(gateway, SILENT); microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: index }); }
    expect(owner.getSnapshot().phase).toBe('listening');
    expect(seen).toEqual([]);
  });

  it('publishes replying once for a whole reply and returns to listening after the hangover', async () => {
    const { owner, gateway, microphone } = await readyCall();
    const seen = phases(owner);
    for (let index = 0; index < 10; index += 1) reply(gateway, SPEECH);
    for (let index = 0; index < 40; index += 1) reply(gateway, SILENT);
    for (let index = 1; index <= 50; index += 1) microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: index });
    expect(seen).toEqual(['replying', 'listening']);
  });

  it('shows thinking after a finished utterance even while silence is queued, and a tool call shows it too', async () => {
    const { owner, gateway } = await readyCall();
    reply(gateway, SILENT);
    gateway.emit({ type: 'transcript', role: 'user', text: 'Weather?', final: true });
    expect(owner.getSnapshot().phase).toBe('thinking');
    gateway.emit({ type: 'transcript', role: 'user', text: 'Oh', final: false });
    expect(owner.getSnapshot().phase).toBe('listening');
    gateway.emit({ type: 'toolCall', name: 'openclaw_agent_consult' });
    expect(owner.getSnapshot().phase).toBe('thinking');
    reply(gateway, SPEECH);
    expect(owner.getSnapshot().phase).toBe('replying');
    gateway.emit({ type: 'toolCall', name: 'openclaw_agent_consult' });
    expect(owner.getSnapshot().phase).toBe('replying');
  });

  it('a late user final after the reply was heard does not show thinking', async () => {
    const { owner, gateway, microphone } = await readyCall();
    gateway.emit({ type: 'transcript', role: 'user', text: 'What time', final: false });
    reply(gateway, SPEECH);
    microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: 1 });
    expect(owner.getSnapshot().phase).toBe('listening');
    gateway.emit({ type: 'transcript', role: 'user', text: 'What time is it?', final: true });
    expect(owner.getSnapshot().phase).toBe('listening');
    // While the reply is still audible a final is late too.
    gateway.emit({ type: 'transcript', role: 'user', text: 'And', final: false });
    reply(gateway, SPEECH);
    gateway.emit({ type: 'transcript', role: 'user', text: 'And tomorrow?', final: true });
    expect(owner.getSnapshot().phase).toBe('replying');
  });

  it('drops reply audio that arrives between ready and the engine starting, and never acknowledges its marks', async () => {
    const parts = setup();
    parts.microphone.startGate.hold = true;
    const started = (_route: { route: string }) => parts.microphone.releaseStarts();
    const starting = parts.owner.start(KEY, 'Example');
    await flush();
    await parts.gateway.answer('talk.session.create', CREATED);
    await starting;
    parts.gateway.emit({ type: 'ready' });
    await flush();
    reply(parts.gateway, SPEECH);
    parts.gateway.emit({ type: 'mark', markName: 'm-unheard' });
    expect(plays(parts.microphone.calls)).toEqual([]);
    expect(parts.owner.getSnapshot().phase).toBe('connecting');
    started({ route: 'built-in-mic>speaker' });
    await flush();
    expect(parts.gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
    // Later audio of the same turn plays, but the turn stays interrupted until a boundary.
    reply(parts.gateway, SPEECH);
    parts.gateway.emit({ type: 'mark', markName: 'm-same-turn' });
    expect(plays(parts.microphone.calls)).toHaveLength(1);
    expect(parts.owner.getSnapshot().phase).toBe('replying');
    parts.microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: 1 });
    expect(parts.gateway.pending('talk.session.acknowledgeMark')).toHaveLength(0);
    // A new turn is a reliable boundary.
    reply(parts.gateway, SPEECH, 't2');
    parts.gateway.emit({ type: 'mark', markName: 'm-next-turn' });
    parts.microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: 2 });
    expect(parts.gateway.pending('talk.session.acknowledgeMark').map(request => request.params.markName)).toEqual(['m-next-turn']);
  });

  const final = (gateway: ReturnType<typeof fakeTransport>, text: string, turnId?: string) =>
    gateway.emit({ type: 'transcript', role: 'user', text, final: true, ...(turnId ? { talkEvent: { type: 'transcript.done', turnId } } : {}) });
  const partial = (gateway: ReturnType<typeof fakeTransport>, text: string) => gateway.emit({ type: 'transcript', role: 'user', text, final: false });
  const drain = (microphone: ReturnType<typeof fakeAudio>, generation: number, through: number) => microphone.emit({ type: 'played', epoch: 1, generation, sequence: through });

  it('a genuinely late final, after its reply was already heard, does not enter thinking', async () => {
    const { owner, gateway, microphone } = await readyCall();
    final(gateway, 'Hello.', 't1');
    reply(gateway, SPEECH, 't1');
    drain(microphone, 0, 1);
    partial(gateway, 'What');
    reply(gateway, SPEECH, 't2');
    drain(microphone, 0, 2);
    final(gateway, 'What time is it?', 't2');
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  const RUN = 'talk-realtime-relay-consult-00000000-0000-4000-8000-000000000001';
  const lifecycle = (gateway: ReturnType<typeof fakeTransport>, phase: string, runId = RUN, sessionKey = KEY) =>
    gateway.frame('agent', { runId, sessionKey, seq: 1, stream: 'lifecycle', data: { phase } });
  const chatState = (gateway: ReturnType<typeof fakeTransport>, state: string, runId = RUN, sessionKey = KEY) =>
    gateway.frame('chat', { runId, sessionKey, seq: 2, state, ...(state === 'delta' ? { message: { role: 'assistant', content: [{ type: 'text', text: 'Mon' }] } } : {}) });

  // Two live relay probes on OpenClaw 2026.11.11 (times in seconds from relay start; ids synthetic).
  const PROBES = {
    'probe B (ack +2.6 s, end +12.5 s, result +21.0 s)': { final: 9.8, start: 10.8, ack: 12.4, deltas: [21.7, 22.1], finishing: 22.2, end: 22.3, result: 30.8 },
    'probe C (ack +3.4 s, end +26.4 s, result +35.1 s)': { final: 9.9, start: 13.1, ack: 13.3, deltas: [35.9, 36.1], finishing: 36.2, end: 36.3, result: 45.0 },
  };

  it.each(Object.entries(PROBES))('replays %s: thinking through the consult and the gap before its spoken result', async (_name, at) => {
    const clock = clockTimers();
    const { owner, gateway, microphone } = await readyCall({}, clock.api);
    const seen = phases(owner);
    let played = 0;
    const speak = () => { reply(gateway, SPEECH, 't1'); };
    const heard = () => { played += 1; drain(microphone, 0, played); };
    const timeline: [number, () => void][] = [
      [at.final, () => final(gateway, 'Ask the agent to run the date command.', 't1')],
      [at.start, () => { lifecycle(gateway, 'start'); lifecycle(gateway, 'model'); }],
      [at.ack, speak], [at.ack + 1.5, heard],                         // "Got it, I heard that."
      ...at.deltas.map(time => [time, () => chatState(gateway, 'delta')] as [number, () => void]),
      [at.finishing, () => lifecycle(gateway, 'finishing')],
      [at.end, () => { lifecycle(gateway, 'end'); chatState(gateway, 'final'); }],
      [at.end + 0.1, () => expect(owner.getSnapshot().phase).toBe('thinking')], // inside the gap
      [at.result, speak], [at.result + 2, heard],
    ];
    for (const [time, step] of timeline.sort((a, b) => a[0] - b[0])) { clock.advanceTo(time); step(); }
    clock.advanceTo(at.result + 120);
    // Captions notify too; the phase itself moves only at these points.
    const transitions = seen.filter((phase, index) => phase !== (index ? seen[index - 1] : 'listening'));
    expect(transitions).toEqual(['thinking', 'replying', 'thinking', 'replying', 'listening']);
    // Only the live relay's own one-second pulse and the call's idle clock are left.
    expect(clock.pending()).toBe(2);
  });

  it('ends the reply wait after a final at the first audible chunk, a new partial or 8 s; audio ends of any turn do not matter', async () => {
    const { owner, gateway, microphone, timers } = await readyCall();
    final(gateway, 'Hm.', 't1');
    gateway.emit({ type: 'audioDone', talkEvent: { type: 'turn.ended', turnId: 't1' } });
    gateway.emit({ type: 'clear', talkEvent: { type: 'turn.cancelled', turnId: 't1' } });
    expect(owner.getSnapshot().phase).toBe('thinking');
    timers.fire(REPLY_WAIT_MS);
    expect(owner.getSnapshot().phase).toBe('listening');
    final(gateway, 'Again.', 't2');
    partial(gateway, 'Actually');
    expect(owner.getSnapshot().phase).toBe('listening');
    final(gateway, 'Actually, the date.', 't3');
    reply(gateway, SPEECH, 't3');
    drain(microphone, 0, 1);
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('a late final within 2 s of audible reply audio awaits nothing; after 2 s it shows thinking for at most 8 s', async () => {
    const { owner, gateway, microphone, timers } = await readyCall();
    final(gateway, 'Hm.', 't1');
    timers.fire(REPLY_WAIT_MS);                 // final(t1) → timeout
    partial(gateway, 'What time');              // partial(t2)
    reply(gateway, SPEECH, 't2');               // audible(t2)
    drain(microphone, 0, 1);
    final(gateway, 'What time is it?', 't2');   // late final(t2), within 2 s
    expect(owner.getSnapshot().phase).toBe('listening');
    partial(gateway, 'And');
    reply(gateway, SPEECH, 't3');
    drain(microphone, 0, 2);
    timers.fire(RECENT_REPLY_MS);               // the late final lands more than 2 s later
    final(gateway, 'And tomorrow?', 't3');
    expect(owner.getSnapshot().phase).toBe('thinking');
    timers.fire(REPLY_WAIT_MS);
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('returns to listening within 15 s when a final lands during a consult or just after its terminal', async () => {
    const { owner, gateway, timers } = await readyCall();
    lifecycle(gateway, 'start');
    final(gateway, 'Is it done?', 't1');        // consult start → final
    lifecycle(gateway, 'end');                  // → consult end
    expect(owner.getSnapshot().phase).toBe('thinking');
    timers.fire(CONSULT_RESULT_WAIT_MS);        // → 15 s
    expect(owner.getSnapshot().phase).toBe('listening');
    lifecycle(gateway, 'start', `${RUN}-2`);
    lifecycle(gateway, 'end', `${RUN}-2`);
    final(gateway, 'Hello?', 't2');             // a final just after the terminal
    timers.fire(REPLY_WAIT_MS);
    expect(owner.getSnapshot().phase).toBe('thinking'); // the result wait still holds
    timers.fire(CONSULT_RESULT_WAIT_MS);
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('with no consult frames at all, the reply wait alone applies and stays bounded', async () => {
    const { owner, gateway, microphone, timers } = await readyCall();
    final(gateway, 'Run the date command.', 't1');
    expect(owner.getSnapshot().phase).toBe('thinking');
    reply(gateway, SPEECH, 't1'); // the provisional ack
    drain(microphone, 0, 1);
    expect(owner.getSnapshot().phase).toBe('listening');
    reply(gateway, SPEECH, 't1'); // the spoken result, with no consult seen in between
    expect(owner.getSnapshot().phase).toBe('replying');
    drain(microphone, 0, 2);
    expect(owner.getSnapshot().phase).toBe('listening');
    timers.fire(RECENT_REPLY_MS);
    final(gateway, 'And the weather?', 't2'); // no ack, no frames
    expect(owner.getSnapshot().phase).toBe('thinking');
    timers.fire(REPLY_WAIT_MS);
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('lets a consult take over the plain wait, so with no provisional ack the result wait still ends', async () => {
    const { owner, gateway, timers } = await readyCall();
    final(gateway, 'Run the date command.', 't1');
    lifecycle(gateway, 'start');
    lifecycle(gateway, 'end');
    expect(owner.getSnapshot().phase).toBe('thinking');
    timers.fire(CONSULT_RESULT_WAIT_MS);
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('ends the result wait at the first audible chunk after the consult ends, even on the same output turn', async () => {
    const { owner, gateway, microphone } = await readyCall();
    final(gateway, 'Run the date command.', 't1');
    lifecycle(gateway, 'start');
    reply(gateway, SPEECH, 't1');                  // the ack is still audible
    lifecycle(gateway, 'end');                     // when the consult ends
    reply(gateway, SPEECH, 't1');                  // the result follows on the same turn, with no audibility flip
    expect(owner.getSnapshot().phase).toBe('replying');
    drain(microphone, 0, 2);
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('ignores consult runs of another session and ordinary runs, and reads a consult it joined mid-run as working', async () => {
    const parts = setup();
    const starting = parts.owner.start(KEY, 'Example');
    await flush();
    await parts.gateway.answer('talk.session.create', CREATED);
    await starting;
    lifecycle(parts.gateway, 'start', 'talk-realtime-consult-before'); // no call listens yet
    parts.gateway.emit({ type: 'ready' });
    await flush();
    // A device can miss a lifecycle start, so the consult's later progress shows it working.
    lifecycle(parts.gateway, 'model', 'talk-realtime-consult-before');
    expect(parts.owner.getSnapshot().phase).toBe('thinking');
    chatState(parts.gateway, 'final', 'talk-realtime-consult-before');
    parts.timers.fire(CONSULT_RESULT_WAIT_MS); // its result wait passes
    lifecycle(parts.gateway, 'start', RUN, OTHER);  // another thread's consult
    lifecycle(parts.gateway, 'start', 'run-ordinary'); // an ordinary run of the call's thread
    expect(parts.owner.getSnapshot().phase).toBe('listening');
    lifecycle(parts.gateway, 'start');
    expect(parts.owner.getSnapshot().phase).toBe('thinking');
    lifecycle(parts.gateway, 'end', RUN, OTHER); // the same run id on another session ends nothing
    expect(parts.owner.getSnapshot().phase).toBe('thinking');
  });

  it('bounds a consult whose end never arrives by the call ending, releasing the listener', async () => {
    const { owner, gateway, timers } = await readyCall();
    lifecycle(gateway, 'start');
    expect(owner.getSnapshot().phase).toBe('thinking');
    const ending = owner.end();
    await gateway.answer('talk.session.close');
    await ending;
    expect(owner.getSnapshot().phase).toBe('ended');
    expect(gateway.consultListeners.size).toBe(0);
    lifecycle(gateway, 'end');
    timers.fire(CONSULT_RESULT_WAIT_MS);
    expect(owner.getSnapshot().phase).toBe('ended');
  });

  it('ends the post-consult wait at its timeout, or earlier at a new user partial', async () => {
    const { owner, gateway, timers } = await readyCall();
    lifecycle(gateway, 'start'); lifecycle(gateway, 'end');
    expect(owner.getSnapshot().phase).toBe('thinking');
    timers.fire(CONSULT_RESULT_WAIT_MS);
    expect(owner.getSnapshot().phase).toBe('listening');
    lifecycle(gateway, 'start', `${RUN}-2`); chatState(gateway, 'aborted', `${RUN}-2`);
    expect(owner.getSnapshot().phase).toBe('thinking');
    partial(gateway, 'Never mind');
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('keeps a running consult through any turn\'s audio end, and shows replying over it', async () => {
    const { owner, gateway, microphone } = await readyCall();
    final(gateway, 'Check the build.', 't2');
    lifecycle(gateway, 'start');
    gateway.emit({ type: 'audioDone', talkEvent: { type: 'turn.ended', turnId: 't1' } });
    gateway.emit({ type: 'audioDone', talkEvent: { type: 'turn.ended', turnId: 't2' } });
    gateway.emit({ type: 'clear', talkEvent: { type: 'turn.cancelled', turnId: 't2' } });
    expect(owner.getSnapshot().phase).toBe('thinking');
    reply(gateway, SPEECH, 't3');
    expect(owner.getSnapshot().phase).toBe('replying');
    drain(microphone, 0, 1);
    expect(owner.getSnapshot().phase).toBe('thinking');
  });

});

describe('VoiceCallOwner terminal outcome in :diagnostics voice', () => {
  const recorded = () => { const call = voiceUplinkSnapshot().calls[0]!; return { outcome: call.outcome, phase: call.outcomePhase, ended: call.endedAt !== null }; };

  it('records an explicit end with its reason and the phase it left, and the ended state names the reason', async () => {
    const { owner, gateway } = await readyCall();
    const ended = owner.end('user');
    await flush();
    expect(recorded()).toEqual({ outcome: { kind: 'user' }, phase: 'listening', ended: true });
    await gateway.answer('talk.session.close');
    await ended;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'user', restartOffered: false, reconnectSuggested: false });
  });

  it('records a switch to another thread as switched, and the new call as its own entry', async () => {
    const { owner, gateway } = await readyCall();
    const next = owner.start(OTHER, 'Example › other');
    await flush();
    const switched = voiceUplinkSnapshot().calls[0]!;
    expect([switched.outcome, switched.outcomePhase]).toEqual([{ kind: 'switched' }, 'listening']);
    await gateway.answer('talk.session.close');
    await flush();
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
    expect(recorded()).toEqual({ outcome: null, phase: null, ended: false });
    expect(voiceUplinkSnapshot().calls[1]!.outcome).toEqual({ kind: 'switched' });
  });

  it('records disconnected, thread-removed, interrupted and gateway-closed ends', async () => {
    const readyCall = (options = {}) => readyCallWithout(options);
    const lost = await readyCall();
    lost.gateway.state.revision = 2;
    lost.owner.observe({ threadPresent: () => true });
    expect(recorded()).toEqual({ outcome: { kind: 'disconnected' }, phase: 'listening', ended: true });
    expect(lost.owner.getSnapshot().endReason).toBe('disconnected');

    const retired = await readyCall();
    const stop = retired.owner.watchConnection();
    retired.gateway.state.status = 'disconnected';
    [...retired.gateway.retiredListeners].forEach(listener => listener());
    expect(recorded().outcome).toEqual({ kind: 'disconnected' });
    stop();

    const removed = await readyCall();
    removed.owner.observe({ threadPresent: key => key !== KEY });
    await flush();
    expect(recorded()).toEqual({ outcome: { kind: 'thread-removed' }, phase: 'listening', ended: true });

    const interrupted = await readyCall();
    interrupted.microphone.emit({ type: 'interruption', phase: 'began' });
    await flush();
    expect(recorded().outcome).toEqual({ kind: 'interrupted' });

    const closed = await readyCall();
    closed.gateway.emit({ type: 'close', reason: 'completed' });
    expect(recorded()).toEqual({ outcome: { kind: 'gateway-closed' }, phase: 'listening', ended: true });
    expect(closed.owner.getSnapshot().endReason).toBe('gateway-closed');
  });

  it('records a failure by its step, never its message, in the phase it failed', async () => {
    const readyCall = (options = {}) => readyCallWithout(options);
    // Observed shape: another thread becomes visible (the bound thread stays present), the user speaks, and the relay fails while thinking.
    const { owner, gateway } = await readyCall();
    owner.observe({ threadPresent: key => key === KEY || key === OTHER });
    expect(owner.getSnapshot().phase).toBe('listening');
    gateway.emit({ type: 'transcript', role: 'user', text: 'What time is it?', final: true });
    expect(owner.getSnapshot().phase).toBe('thinking');
    gateway.emit({ type: 'error', message: 'Realtime provider refused the session.' });
    expect(recorded()).toEqual({ outcome: { kind: 'failed', category: 'gateway-error' }, phase: 'thinking', ended: true });
    expect(JSON.stringify(voiceUplinkSnapshot())).not.toContain('Realtime provider');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', endReason: null });

    const appended = await readyCall();
    appended.microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0 });
    appended.gateway.first('talk.session.appendAudio').reject(new Error('talk.session.appendAudio timed out'));
    await flush();
    expect(recorded()).toEqual({ outcome: { kind: 'failed', category: 'append-failed' }, phase: 'listening', ended: true });

    const engine = await readyCall();
    engine.microphone.emit({ type: 'engine', kind: 'failed', message: 'Audio services were reset.' });
    expect(recorded().outcome).toEqual({ kind: 'failed', category: 'engine-stopped' });

    const early = setup();
    const started = early.owner.start(KEY, 'Example › main');
    await flush();
    await early.gateway.answer('talk.session.create', CREATED);
    await started;
    early.gateway.emit({ type: 'close', reason: 'completed' });
    expect(recorded()).toEqual({ outcome: { kind: 'failed', category: 'closed-before-ready' }, phase: 'connecting', ended: true });
  });

  it('records the event that ended the call, whatever start is queued behind it', async () => {
    // A Gateway close before ready, with a same-thread start queued but not yet run.
    const early = setup();
    const started = early.owner.start(KEY, 'Example › main');
    await flush();
    await early.gateway.answer('talk.session.create', CREATED);
    await started;
    const queued = early.owner.start(KEY, 'Example › main');
    early.gateway.emit({ type: 'close', reason: 'completed' });
    expect(recorded()).toEqual({ outcome: { kind: 'failed', category: 'closed-before-ready' }, phase: 'connecting', ended: true });
    // The queued start then runs as a fresh call, which has its own entry.
    await flush();
    expect(early.owner.getSnapshot()).toMatchObject({ sessionKey: KEY, callId: 2 });
    expect(voiceUplinkSnapshot().calls[1]!.outcome).toEqual({ kind: 'failed', category: 'closed-before-ready' });
    void queued;

    // A Gateway error on a live call in the same window, with no rejoin (a rejoining call adopts the queued start).
    const live = await readyCallWithout();
    const again = live.owner.start(KEY, 'Example › main');
    live.gateway.emit({ type: 'error', message: 'Realtime provider refused the session.' });
    expect(recorded()).toEqual({ outcome: { kind: 'failed', category: 'gateway-error' }, phase: 'listening', ended: true });
    await flush();
    expect(live.owner.getSnapshot()).toMatchObject({ sessionKey: KEY, callId: 2 });
    expect(voiceUplinkSnapshot().calls[1]!.outcome).toEqual({ kind: 'failed', category: 'gateway-error' });
    void again;
  });

  it('commits a hang-up before anyone hears the call is ending, so a close delivered then cannot win', async () => {
    const { owner, gateway } = await readyCall();
    const unsubscribe = owner.subscribe(() => { if (owner.getSnapshot().phase === 'ending') gateway.emit({ type: 'close', reason: 'completed' }); });
    const ended = owner.end('user');
    await flush();
    unsubscribe();
    expect(recorded()).toEqual({ outcome: { kind: 'user' }, phase: 'listening', ended: true });
    if (gateway.pending('talk.session.close').length) await gateway.answer('talk.session.close');
    await ended;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'user' });
  });

  it('records a refused start and a start that a newer one replaced', async () => {
    const refused = setup({ routeFor: key => route(key, { enforcement: { active: false, reason: 'hook-grant-missing' } }) });
    await refused.owner.start(KEY, 'Example › main');
    expect(recorded()).toEqual({ outcome: { kind: 'failed', category: 'route-refused' }, phase: 'connecting', ended: true });

    const { owner, gateway } = setup();
    const first = owner.start(KEY, 'Example › main');
    await flush();
    // A newer start arrives while the first waits for its relay; the first retires once its create answers.
    const second = owner.start(OTHER, 'Example › other');
    await gateway.answer('talk.session.create', CREATED);
    await first;
    // The second start has already begun its own entry, so the replaced call is the one before it.
    const replaced = voiceUplinkSnapshot().calls[1]!;
    expect([replaced.outcome, replaced.outcomePhase, replaced.endedAt !== null]).toEqual([{ kind: 'superseded' }, 'connecting', true]);
    await gateway.answer('talk.session.close');
    await flush();
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await second;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'connecting', sessionKey: OTHER });
    expect(recorded().outcome).toBeNull();
  });
});

describe('VoiceCallOwner continuity: holds and rejoins', () => {
  // Distinct waits, so the manual clock fires exactly one step at a time.
  const POLICY: VoiceContinuity = { rejoinDelaysMs: [101, 102, 103], rejoinWindowMs: 5_000, holdMs: 60_000, stableMs: 45_000, idleMs: 900_000 };
  const CUE = 'Q1VF';

  async function liveCall(options: Parameters<typeof fakeTransport>[0] = {}, resumes = true) {
    const gateway = fakeTransport(options), microphone = fakeAudio('granted', resumes), timers = manualTimers();
    const owner = new VoiceCallOwner(gateway.transport, microphone.audio, timers.api, { ready: CUE }, POLICY);
    const unwatch = owner.watchConnection();
    const started = owner.start(KEY, 'Example › main');
    await flush();
    await gateway.answer('talk.session.create', CREATED);
    await started;
    gateway.emit({ type: 'ready' });
    await flush();
    // Captured audio got through, so the ready cue plays; it has played, so nothing is left queued.
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0 });
    await gateway.answer('talk.session.appendAudio');
    timers.fire(CUE_SETTLE_MS);
    expect(microphone.calls.at(-1)).toBe(`play:${CUE}@0.1`);
    microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: 1 });
    microphone.calls.length = 0;
    return { gateway, microphone, timers, owner, unwatch };
  }
  type Live = Awaited<ReturnType<typeof liveCall>>;
  const dropSocket = ({ gateway }: Live) => { gateway.state.status = 'disconnected'; [...gateway.retiredListeners].forEach(listener => listener()); };
  const reconnect = ({ gateway }: Live) => { gateway.state.revision += 1; gateway.state.status = 'connected'; };
  const take = (gateway: Live['gateway'], method: string) => {
    const request = gateway.first(method);
    gateway.requests.splice(gateway.requests.indexOf(request), 1);
    return request;
  };
  /** Fires rejoin wait `ms`, then answers that attempt's create with `relay` and makes it ready. */
  async function rejoin({ gateway, timers }: Live, ms: number, relay: string) {
    timers.fire(ms);
    await flush();
    expect(gateway.pending('talk.session.create').map(request => request.params.sessionKey)).toEqual([KEY]);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: relay });
    gateway.emit({ type: 'ready' }, relay);
    await flush();
  }

  it('rejoins the same thread after its socket drops, keeping the microphone, the socket hold and the call identity', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone, timers } = live;
    const { callId } = owner.getSnapshot();
    dropSocket(live);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'rejoining', callId, sessionKey: KEY });
    expect(microphone.calls).not.toContain('stop');
    // The call still listens on the connection, so the workspace keeps holding the socket through background.
    expect(gateway.talkListeners.size).toBe(1);
    // Still down: the first attempt sends nothing and the next one waits.
    timers.fire(101);
    await flush();
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    expect(owner.getSnapshot().phase).toBe('rejoining');
    reconnect(live);
    await rejoin(live, 102, 'relay-2');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', callId, sessionKey: KEY });
    // The engine was never stopped.
    expect(microphone.calls).toEqual(['start']);
    expect(gateway.talkListeners.size).toBe(1);
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0 });
    expect(gateway.first('talk.session.appendAudio').params.sessionId).toBe('relay-2');
    // Once audio gets through the rejoined relay, the ready cue says the call is back.
    await gateway.answer('talk.session.appendAudio');
    timers.fire(CUE_SETTLE_MS);
    expect(microphone.calls).toEqual(['start', `play:${CUE}@0.1`]);
  });

  it('rejoins after a Gateway error, closing the errored relay first (11 Dec 11:46 iPad field case)', async () => {
    const live = await liveCall();
    const { owner, gateway } = live;
    gateway.emit({ type: 'error', message: 'Voice steering was refused.' });
    expect(owner.getSnapshot()).toMatchObject({ phase: 'rejoining', message: '' });
    // The Gateway then closes the relay itself; the retired relay ignores that.
    gateway.emit({ type: 'close', reason: 'error' });
    expect(owner.getSnapshot().phase).toBe('rejoining');
    const close = take(gateway, 'talk.session.close');
    expect(close.params.sessionId).toBe(RELAY);
    close.reject(refusal('Unknown Talk session', 'UNAVAILABLE'));
    await flush();
    await rejoin(live, 101, 'relay-2');
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('rejoins after the Gateway closes a live relay, and after an append stops answering', async () => {
    const closed = await liveCall();
    closed.gateway.emit({ type: 'close', reason: 'completed' });
    expect(closed.owner.getSnapshot().phase).toBe('rejoining');
    expect(closed.gateway.pending('talk.session.close')).toHaveLength(0);
    await rejoin(closed, 101, 'relay-2');
    expect(closed.owner.getSnapshot().phase).toBe('listening');

    const appended = await liveCall();
    appended.microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0 });
    take(appended.gateway, 'talk.session.appendAudio').reject(new Error('talk.session.appendAudio timed out'));
    await flush();
    expect(appended.owner.getSnapshot().phase).toBe('rejoining');
    await appended.gateway.answer('talk.session.close');
    await rejoin(appended, 101, 'relay-2');
    expect(appended.owner.getSnapshot().phase).toBe('listening');
  });

  it('ends as rejoin-failed once the budget is spent, releasing the microphone and the socket hold', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone, timers } = live;
    dropSocket(live);
    for (const ms of POLICY.rejoinDelaysMs) { timers.fire(ms); await flush(); }
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'rejoin-failed', message: expect.stringMatching(/could not rejoin, so the call ended/u), restartOffered: true, sessionKey: KEY });
    expect(microphone.calls).toContain('stop');
    expect(gateway.talkListeners.size).toBe(0);
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    // The connection never came back, so no attempt made a relay: the lost relay is the one marked.
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ rejoinAttempt: 0, rejoinGaveUp: true, outcome: { kind: 'lost', cause: 'disconnected' } });
  });

  it('a rejoin blocked by an unfinished close runs out with the existing Reconnect offer', async () => {
    const live = await liveCall();
    const { owner, gateway, timers } = live;
    gateway.emit({ type: 'error', message: 'Relay failed.' });
    // The errored relay's close never answers on this connection, so no attempt is admitted.
    for (const ms of POLICY.rejoinDelaysMs) {
      timers.fire(ms); await flush();
      timers.fire(ADMISSION_WAIT_MS); await flush();
      for (const retry of gateway.pending('talk.session.close').slice(1)) { gateway.requests.splice(gateway.requests.indexOf(retry), 1); retry.reject(refusal('Realtime relay close failed', 'UNAVAILABLE')); }
      timers.fire(CONTROL_RETRY_WAIT); await flush();
    }
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: PREVIOUS_CALL_CLOSING, reconnectSuggested: true });
  });

  it('a window running out while an attempt waits for admission keeps the Reconnect offer of the blocked close', async () => {
    const live = await liveCall();
    const { owner, gateway, timers, microphone } = live;
    gateway.emit({ type: 'error', message: 'Relay failed.' });
    // The first attempt fails because the errored relay's close never answers.
    timers.fire(101); await flush();
    timers.fire(ADMISSION_WAIT_MS); await flush();
    for (const retry of gateway.pending('talk.session.close').slice(1)) { gateway.requests.splice(gateway.requests.indexOf(retry), 1); retry.reject(refusal('Realtime relay close failed', 'UNAVAILABLE')); }
    timers.fire(CONTROL_RETRY_WAIT); await flush();
    expect(owner.getSnapshot().phase).toBe('rejoining');
    // The second attempt is still waiting for admission when the window runs out.
    timers.fire(102); await flush();
    timers.fire(POLICY.rejoinWindowMs); await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: PREVIOUS_CALL_CLOSING, reconnectSuggested: true });
    expect(microphone.calls).toContain('stop');
    timers.fire(ADMISSION_WAIT_MS); await flush();
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
  });

  /** A live call on a virtual clock, so a window's remaining time can be checked to the millisecond. Rejoin waits are 3 s. */
  async function clockedCall() {
    let now = 0, next = 0;
    const pending = new Map<number, { run: () => void; due: number }>();
    const api: VoiceTimers = { setTimeout: (run, ms) => { next += 1; pending.set(next, { run, due: now + ms }); return next; }, clearTimeout: handle => { pending.delete(handle as number); }, now: () => now };
    const advance = async (ms: number) => {
      const target = now + ms;
      for (;;) {
        const due = [...pending].filter(([, timer]) => timer.due <= target).sort((a, b) => a[1].due - b[1].due || a[0] - b[0])[0];
        if (!due) break;
        pending.delete(due[0]); now = due[1].due; due[1].run(); await flush();
      }
      now = target;
    };
    const gateway = fakeTransport(), microphone = fakeAudio('granted', true);
    const owner = new VoiceCallOwner(gateway.transport, microphone.audio, api, undefined, { rejoinDelaysMs: [3_000, 3_000, 3_000, 3_000], rejoinWindowMs: 5_000, holdMs: 60_000, stableMs: 45_000, idleMs: 900_000 });
    owner.watchConnection();
    const started = owner.start(KEY, 'Example');
    await flush();
    await gateway.answer('talk.session.create', CREATED);
    await started;
    gateway.emit({ type: 'ready' });
    await flush();
    return { gateway, microphone, owner, advance };
  }

  it('a hold pauses the rejoin window rather than restarting it', async () => {
    const { gateway, microphone, owner, advance } = await clockedCall();
    gateway.state.status = 'disconnected';
    [...gateway.retiredListeners].forEach(listener => listener());
    await advance(2_000);
    microphone.emit({ type: 'interruption', phase: 'began' });
    await advance(30_000);
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    expect(owner.getSnapshot().phase).toBe('rejoining');
    // 3 s of the window were left when the hold began.
    await advance(2_999);
    expect(owner.getSnapshot().phase).toBe('rejoining');
    await advance(1);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'rejoin-failed' });
  });

  it('a hold during an attempt still in flight keeps the rest of the window, so a slow create cannot outlast it', async () => {
    const { gateway, microphone, owner, advance } = await clockedCall();
    gateway.state.status = 'disconnected';
    [...gateway.retiredListeners].forEach(listener => listener());
    gateway.state.revision += 1; gateway.state.status = 'connected';
    await advance(3_000);
    expect(gateway.pending('talk.session.create')).toHaveLength(1);
    await advance(500);
    microphone.emit({ type: 'interruption', phase: 'began' });
    await advance(10_000);
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    expect(owner.getSnapshot().phase).toBe('rejoining');
    // 1.5 s of the window were left when the hold began; the create is still unanswered.
    await advance(1_499);
    expect(owner.getSnapshot().phase).toBe('rejoining');
    await advance(1);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'rejoin-failed' });
  });

  it('a resume the engine ignored, with no newer interruption, ends the call as interrupted with no cue or resume counted', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    microphone.audio.resumeAfterInterruption = async (id: number) => { microphone.calls.push(`resume:${id}`); return { resumed: false }; };
    microphone.calls.length = 0;
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    await gateway.answer('talk.session.close');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'interrupted' });
    expect(plays(microphone.calls)).toEqual([]);
    expect(voiceUplinkText(voiceUplinkSnapshot())).toContain('holds=1 resumed=0');
  });

  it('a resume the engine ignored because a newer interruption began leaves the call held for that one', async () => {
    const live = await liveCall();
    const { owner, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    let answer!: () => void;
    microphone.audio.resumeAfterInterruption = () => new Promise(resolve => { answer = () => resolve({ resumed: false }); });
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    microphone.emit({ type: 'interruption', phase: 'began' });
    answer();
    await flush();
    expect(owner.getSnapshot().phase).toBe('held');
  });

  it('keeps the hold deadline while a resume is unanswered', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone, timers } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    microphone.audio.resumeAfterInterruption = () => new Promise(() => undefined);
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    expect(owner.getSnapshot().phase).toBe('held');
    timers.fire(POLICY.holdMs);
    await flush();
    await gateway.answer('talk.session.close');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'interrupted' });
  });

  it('an ignored resume answered after a hang-up sends no second stop', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    let answer!: () => void;
    microphone.audio.resumeAfterInterruption = () => new Promise(resolve => { answer = () => resolve({ resumed: false }); });
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    microphone.calls.length = 0;
    const ended = owner.end();
    await flush();
    await gateway.answer('talk.session.close');
    await ended;
    answer();
    await flush();
    expect(microphone.calls.filter(call => call === 'stop')).toEqual(['stop']);
  });

  it('an ignored resume ends only its own call, so a thread switch queued behind a rejoin still starts', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone, timers } = live;
    dropSocket(live); reconnect(live);
    timers.fire(101); await flush();
    expect(gateway.pending('talk.session.create').map(request => request.params.sessionKey)).toEqual([KEY]);
    microphone.emit({ type: 'interruption', phase: 'began' });
    let answer!: () => void;
    microphone.audio.resumeAfterInterruption = () => new Promise(resolve => { answer = () => resolve({ resumed: false }); });
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    const switched = owner.start(OTHER, 'Other');
    await flush();
    answer();
    await flush();
    // The old attempt's relay is closed once its create answers, then the queued switch runs.
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await flush();
    if (gateway.pending('talk.session.close').length) await gateway.answer('talk.session.close');
    await flush();
    expect(gateway.pending('talk.session.create').map(request => request.params.sessionKey)).toEqual([OTHER]);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-3' });
    await switched;
    expect(owner.getSnapshot()).toMatchObject({ sessionKey: OTHER, phase: 'connecting' });
  });

  it('a resume rejected after a hang-up sends no second stop', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    let reject!: () => void;
    microphone.audio.resumeAfterInterruption = () => new Promise((_resolve, fail) => { reject = () => fail(new Error('Session activation failed.')); });
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    microphone.calls.length = 0;
    const ended = owner.end();
    await flush();
    await gateway.answer('talk.session.close');
    await ended;
    reject();
    await flush();
    expect(microphone.calls.filter(call => call === 'stop')).toEqual(['stop']);
  });

  it('a window running out after the old close was confirmed and a create was sent ends without a stale Reconnect', async () => {
    const live = await liveCall();
    const { owner, gateway, timers } = live;
    gateway.emit({ type: 'error', message: 'Relay failed.' });
    timers.fire(101); await flush();
    timers.fire(ADMISSION_WAIT_MS); await flush();
    for (const retry of gateway.pending('talk.session.close').slice(1)) { gateway.requests.splice(gateway.requests.indexOf(retry), 1); retry.reject(refusal('Realtime relay close failed', 'UNAVAILABLE')); }
    timers.fire(CONTROL_RETRY_WAIT); await flush();
    // The original close is confirmed now, so the next attempt is admitted and its create is sent.
    await gateway.answer('talk.session.close');
    timers.fire(102); await flush();
    const create = take(gateway, 'talk.session.create');
    timers.fire(POLICY.rejoinWindowMs); await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'rejoin-failed', reconnectSuggested: false });
    create.resolve({ ...CREATED, relaySessionId: 'relay-2' });
    await flush();
    expect(gateway.first('talk.session.close').params.sessionId).toBe('relay-2');
  });

  it('a hang-up while rejoining is final: no further attempt, and the microphone stops', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone, timers } = live;
    dropSocket(live);
    await owner.end();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'user' });
    expect(microphone.calls).toContain('stop');
    expect(gateway.talkListeners.size).toBe(0);
    reconnect(live);
    timers.fire(101);
    await flush();
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
  });

  it('switching threads while rejoining ends the call and starts only the new thread', async () => {
    const live = await liveCall();
    const { owner, gateway, timers } = live;
    dropSocket(live);
    reconnect(live);
    const next = owner.start(OTHER, 'Other');
    await flush();
    timers.fire(101);
    await flush();
    expect(gateway.pending('talk.session.create').map(request => request.params.sessionKey)).toEqual([OTHER]);
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await next;
    expect(owner.getSnapshot()).toMatchObject({ phase: 'connecting', sessionKey: OTHER });
  });

  it('a removed thread or a refused route while rejoining is final', async () => {
    const removed = await liveCall();
    dropSocket(removed);
    removed.owner.observe({ threadPresent: key => key !== KEY });
    await flush();
    expect(removed.owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'thread-removed' });

    let enforced = true;
    const refused = await liveCall({ routeFor: key => route(key, { enforcement: enforced ? { active: true } : { active: false, reason: 'hook-grant-missing' } }) });
    dropSocket(refused);
    reconnect(refused);
    enforced = false;
    refused.timers.fire(101);
    await flush();
    expect(refused.owner.getSnapshot().phase).toBe('failed');
    expect(refused.gateway.pending('talk.session.create')).toHaveLength(0);
    expect(refused.microphone.calls).toContain('stop');
    refused.timers.fire(102);
    await flush();
    expect(refused.gateway.pending('talk.session.create')).toHaveLength(0);
  });

  it.each(ROUTE_OUTAGES)('a route read that failed with %s is not a refusal: a live call tries again and comes back', async (_label, outage) => {
    let stalled = false;
    const live = await liveCall({ routeFor: key => stalled ? outage : route(key) });
    const { owner, gateway, microphone, timers } = live;
    const { callId } = owner.getSnapshot();
    // The connection stalls both ways: an append goes unanswered, and so does the first rejoin's route read.
    stalled = true;
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 40, rms: 0 });
    take(gateway, 'talk.session.appendAudio').reject(gatewayRequestFailure('talk.session.appendAudio timed out', true));
    await flush();
    await gateway.answer('talk.session.close');
    timers.fire(101);
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'rejoining', callId, message: '' });
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    expect(microphone.calls).not.toContain('stop');
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ rejoinAttempt: 1, outcome: { kind: 'failed', category: 'route-unanswered' } });
    stalled = false;
    await rejoin(live, 102, 'relay-2');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', callId, sessionKey: KEY });
  });

  it('an ended call leaves no timer running', async () => {
    const clock = clockTimers();
    const { owner, gateway } = await readyCall({}, clock.api);
    clock.advanceTo(5);
    const ended = owner.end('user');
    await gateway.answer('talk.session.close');
    await ended;
    expect(clock.pending()).toBe(0);
  });

  it('an append deadline that passed while the app was suspended waits for the relay to answer before the call rejoins', async () => {
    for (const answers of [true, false]) {
      let now = 0;
      const gateway = fakeTransport(), microphone = fakeAudio(), timers = manualTimers();
      const owner = new VoiceCallOwner(gateway.transport, microphone.audio, { ...timers.api, now: () => now }, undefined, POLICY);
      const started = owner.start(KEY, 'Example › main');
      await flush();
      await gateway.answer('talk.session.create', CREATED);
      await started;
      gateway.emit({ type: 'ready' });
      await flush();
      const speak = () => microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: now, rms: 0 });
      speak();
      now += 40_000;
      take(gateway, 'talk.session.appendAudio').reject(gatewayRequestFailure('talk.session.appendAudio timed out', true));
      await flush();
      expect(owner.getSnapshot().phase).toBe('listening');
      speak();
      if (answers) await gateway.answer('talk.session.appendAudio');
      timers.fire(STALL_GRACE_MS);
      expect(owner.getSnapshot().phase).toBe(answers ? 'listening' : 'rejoining');
      expect(gateway.pending('talk.session.close')).toHaveLength(answers ? 0 : 1);
    }
  });

  it('a short outage on an open socket keeps the same relay, and nothing said during it is replayed', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone } = live;
    const FRAME = 'A'.repeat(2_560);
    const speak = (from: number, count: number) => { for (let index = 0; index < count; index += 1) microphone.emit({ type: 'frame', audioBase64: FRAME, timestampMs: (from + index) * 40, rms: 0 }); };
    const appends = () => gateway.pending('talk.session.appendAudio').map(request => Number(request.params.timestamp) / 40);
    // 20 s with no answer: 3 s of speech is in flight and the rest is dropped, not queued.
    speak(1, 500);
    expect(appends()).toHaveLength(75);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', notice: expect.stringContaining('fell behind') });
    for (let index = 0; index < 75; index += 1) await gateway.answer('talk.session.appendAudio');
    speak(501, 2);
    expect(appends()).toEqual([501, 502]);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', notice: expect.stringContaining('caught up') });
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
    // A longer outage loses the relay: the rejoined one hears only what is said from then on.
    speak(503, 100);
    for (const request of gateway.pending('talk.session.appendAudio')) gateway.requests.splice(gateway.requests.indexOf(request), 1);
    gateway.emit({ type: 'error', message: 'Relay failed.' });
    speak(700, 100);
    await gateway.answer('talk.session.close');
    await rejoin(live, 101, 'relay-2');
    expect(appends()).toEqual([]);
    speak(900, 1);
    expect(gateway.first('talk.session.appendAudio').params).toMatchObject({ sessionId: 'relay-2', timestamp: 900 * 40 });
  });

  it('a route read that is never answered spends the rejoin budget and then offers a restart', async () => {
    let stalled = false;
    const live = await liveCall({ routeFor: key => stalled ? gatewayRequestFailure('vimicate.talk.route.read timed out', true) : route(key) });
    const { owner, gateway, microphone, timers } = live;
    gateway.emit({ type: 'close', reason: 'completed' });
    stalled = true;
    for (const ms of POLICY.rejoinDelaysMs) { timers.fire(ms); await flush(); }
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'rejoin-failed', restartOffered: true });
    expect(microphone.calls).toContain('stop');
    expect(gateway.talkListeners.size).toBe(0);
  });

  it('holds the call for other audio and resumes the same relay when the system says it ended', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone } = live;
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 1000, rms: 0 });
    await gateway.answer('talk.session.appendAudio');
    gateway.emit({ type: 'audio', audioBase64: 'AAAA', talkEvent: { turnId: 't1' } });
    microphone.emit({ type: 'interruption', phase: 'began' });
    expect(owner.getSnapshot().phase).toBe('held');
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
    // Queued reply audio is flushed, nothing is sent and new reply audio is not played.
    expect(plays(microphone.calls)).toEqual(['play:AAAA@0.2', 'flush@1']);
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 1040, rms: 0 });
    gateway.emit({ type: 'audio', audioBase64: 'BBBB', talkEvent: { turnId: 't2' } });
    expect(gateway.pending('talk.session.appendAudio')).toHaveLength(0);
    expect(owner.getSnapshot().phase).toBe('held');
    microphone.calls.length = 0;
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    // The native resume rebuilds the engine without deactivating the session (no stop), and the relay acknowledges the rebuild.
    expect(microphone.calls).toEqual(['resume:1', 'ack:101']);
    expect(owner.getSnapshot().phase).toBe('listening');
    // The native framer carries its sample count across the rebuild, so timestamps pass through unchanged.
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 1080, rms: 0 });
    expect(gateway.first('talk.session.appendAudio').params).toMatchObject({ sessionId: RELAY, timestamp: 1080 });
    // Once audio sent after the resume gets through, the ready cue says the call is back.
    await gateway.answer('talk.session.appendAudio');
    live.timers.fire(CUE_SETTLE_MS);
    expect(microphone.calls).toEqual(['resume:1', 'ack:101', `play:${CUE}@2.3`]);
    expect(voiceUplinkText(voiceUplinkSnapshot())).toContain('holds=1 resumed=1');
  });

  /** Makes the native resume wait until the test releases it, recording when it was asked and when it finished. */
  const deferResume = (microphone: Live['microphone']) => {
    const pending: { resolve: () => void; reject: (error: Error) => void }[] = [];
    microphone.audio.resumeAfterInterruption = (id: number) => new Promise((resolve, reject) => {
      microphone.calls.push(`resume:${id}`);
      pending.push({ resolve: () => { microphone.calls.push('resumed'); resolve({ resumed: true, route: 'built-in-mic>speaker' }); }, reject });
    });
    return pending;
  };

  it('a hang-up while the engine resumes after a hold leaves the microphone off', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    const resumes = deferResume(microphone);
    microphone.calls.length = 0;
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    const ended = owner.end();
    await flush();
    if (gateway.pending('talk.session.close').length) await gateway.answer('talk.session.close');
    await ended;
    resumes.splice(0).forEach(resume => resume.resolve());
    await flush();
    // The resume finished after the hang-up's stop, so the engine is stopped again and no cue plays.
    expect(microphone.calls.lastIndexOf('stop')).toBeGreaterThan(microphone.calls.indexOf('resumed'));
    expect(plays(microphone.calls)).toEqual([]);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'user' });
  });

  it('a second interruption while the engine resumes keeps the call held, with one cue and one resume counted', async () => {
    const live = await liveCall();
    const { owner, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    const resumes = deferResume(microphone);
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    microphone.emit({ type: 'interruption', phase: 'began' });
    resumes.splice(0).forEach(resume => resume.resolve());
    await flush();
    expect(owner.getSnapshot().phase).toBe('held');
    expect(plays(microphone.calls).filter(call => call.startsWith(`play:${CUE}`))).toEqual([]);
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    resumes.splice(0).forEach(resume => resume.resolve());
    await flush();
    expect(owner.getSnapshot().phase).toBe('listening');
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 2000, rms: 0 });
    await live.gateway.answer('talk.session.appendAudio');
    live.timers.fire(CUE_SETTLE_MS);
    expect(plays(microphone.calls).filter(call => call.startsWith(`play:${CUE}`))).toHaveLength(1);
    expect(voiceUplinkText(voiceUplinkSnapshot())).toContain('holds=2 resumed=1');
    // Each resume names the interruption it ends, so the engine can refuse the superseded one.
    expect(microphone.calls.filter(call => call.startsWith('resume:'))).toEqual(['resume:1', 'resume:2']);
  });

  it('an interruption end without an id (a binary that cannot fence its resume) ends the call', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true }, true);
    await flush();
    await gateway.answer('talk.session.close');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'interrupted' });
    expect(microphone.calls.filter(call => call.startsWith('resume'))).toEqual([]);
  });

  it('a resume that fails after the call moved on is ignored; one that fails on the held call ends it', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    const resumes = deferResume(microphone);
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    microphone.emit({ type: 'interruption', phase: 'began' });
    resumes.splice(0).forEach(resume => resume.reject(new Error('Session activation failed.')));
    await flush();
    expect(owner.getSnapshot().phase).toBe('held');
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    resumes.splice(0).forEach(resume => resume.reject(new Error('Session activation failed.')));
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', message: 'Session activation failed.' });
    expect(gateway.first('talk.session.close').params.sessionId).toBe(RELAY);
  });

  it('ends the call when the system advises not to resume after the interruption', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: false });
    await flush();
    await gateway.answer('talk.session.close');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'interrupted' });
    expect(microphone.calls.filter(call => call.startsWith('resume'))).toEqual([]);
  });

  it('without the native resume (an older binary), an interruption ends a live call as before, even while rejoining', async () => {
    const live = await liveCall({}, false);
    const { owner, gateway, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    await flush();
    await gateway.answer('talk.session.close');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'interrupted' });

    const rejoining = await liveCall({}, false);
    dropSocket(rejoining);
    expect(rejoining.owner.getSnapshot().phase).toBe('rejoining');
    rejoining.microphone.emit({ type: 'interruption', phase: 'began' });
    await flush();
    expect(rejoining.owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'interrupted' });
    expect(rejoining.microphone.calls).toContain('stop');
    reconnect(rejoining);
    rejoining.timers.fire(101);
    await flush();
    expect(rejoining.gateway.pending('talk.session.create')).toHaveLength(0);
  });

  it('a live call keeps one frame subscription: the call line hears interruptions on their own', async () => {
    const live = await liveCall();
    expect(live.microphone.listeners.size).toBe(1);
    expect(live.microphone.interruptionListeners.size).toBe(1);
    const ended = live.owner.end();
    await flush();
    await live.gateway.answer('talk.session.close');
    await ended;
    expect(live.microphone.listeners.size + live.microphone.interruptionListeners.size).toBe(0);
  });

  it('a hold past its window ends the call as interrupted and closes the relay', async () => {
    const live = await liveCall();
    const { owner, gateway, timers, microphone } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    timers.fire(POLICY.holdMs);
    await flush();
    await gateway.answer('talk.session.close');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'interrupted' });
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    expect(owner.getSnapshot().phase).toBe('ended');
  });

  it('a relay lost during a hold rejoins only after the other audio ends', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone, timers } = live;
    microphone.emit({ type: 'interruption', phase: 'began' });
    dropSocket(live);
    expect(owner.getSnapshot().phase).toBe('held');
    reconnect(live);
    timers.fire(101);
    await flush();
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
    await flush();
    expect(owner.getSnapshot().phase).toBe('rejoining');
    await rejoin(live, 101, 'relay-2');
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('an interruption before the call was ever live still ends it', async () => {
    const gateway = fakeTransport(), mic = fakeAudio('granted'), timers = manualTimers();
    const owner = new VoiceCallOwner(gateway.transport, mic.audio, timers.api, { ready: CUE }, POLICY);
    const started = owner.start(KEY, 'Example');
    await flush();
    mic.emit({ type: 'interruption', phase: 'began' });
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'interrupted' });
    // The relay its create still opens is closed, and nothing rejoins.
    await gateway.answer('talk.session.create', CREATED);
    await started;
    await flush();
    expect(gateway.first('talk.session.close').params.sessionId).toBe(RELAY);
    timers.fire(101);
    await flush();
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
  });

  it('a rejoined relay that stays ready earns a fresh budget; one that fails at once does not', async () => {
    const live = await liveCall();
    const { owner, gateway, timers } = live;
    dropSocket(live); reconnect(live);
    await rejoin(live, 101, 'relay-2');
    // Lost again at once: the next attempt uses the next wait.
    gateway.emit({ type: 'close', reason: 'completed' }, 'relay-2');
    await rejoin(live, 102, 'relay-3');
    timers.fire(POLICY.stableMs);
    gateway.emit({ type: 'close', reason: 'completed' }, 'relay-3');
    expect(owner.getSnapshot().phase).toBe('rejoining');
    // Two Gateway-closed relays fill the connection, so a reconnect lets the fresh budget's first attempt in.
    reconnect(live);
    await rejoin(live, 101, 'relay-4');
    expect(owner.getSnapshot().phase).toBe('listening');
  });

  it('a removed thread wins over a lost connection reported in the same observation', async () => {
    const live = await liveCall();
    live.gateway.state.revision = 2;
    live.owner.observe({ threadPresent: key => key !== KEY });
    await flush();
    expect(live.owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'thread-removed' });
    live.timers.fire(101);
    await flush();
    expect(live.gateway.pending('talk.session.create')).toHaveLength(0);
  });

  it('gives up when rejoining outlasts its time window, closing an attempt still in flight', async () => {
    const live = await liveCall();
    const { owner, gateway, timers, microphone } = live;
    dropSocket(live); reconnect(live);
    timers.fire(101);
    await flush();
    // The create is slow; the window from the loss runs out first.
    const create = take(gateway, 'talk.session.create');
    timers.fire(POLICY.rejoinWindowMs);
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'rejoin-failed', restartOffered: true });
    expect(microphone.calls).toContain('stop');
    create.resolve({ ...CREATED, relaySessionId: 'relay-2' });
    await flush();
    expect(gateway.first('talk.session.close').params.sessionId).toBe('relay-2');
    timers.fire(102);
    await flush();
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
  });

  it('rejoins through every relay the Gateway ends at its time limit, for as long as the call goes on', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone, timers } = live;
    const { callId } = owner.getSnapshot();
    let relay = RELAY;
    for (const next of ['relay-2', 'relay-3', 'relay-4']) {
      gateway.emit({ type: 'close', reason: 'completed' }, relay);
      expect(owner.getSnapshot().phase).toBe('rejoining');
      await rejoin(live, 101, next);
      expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', callId, sessionKey: KEY });
      timers.fire(POLICY.stableMs); // half an hour of talking earns a fresh budget
      relay = next;
    }
    expect(microphone.calls).not.toContain('stop');
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
  });

  it('retries a rejoin the Gateway has no room for yet within its budget, and carries on once there is', async () => {
    const live = await liveCall();
    const { owner, gateway, microphone, timers } = live;
    const { callId } = owner.getSnapshot();
    gateway.emit({ type: 'close', reason: 'completed' });
    timers.fire(101); await flush();
    take(gateway, 'talk.session.create').reject(noCapacity()); await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'rejoining', callId });
    await rejoin(live, 102, 'relay-2');
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', callId, reconnectSuggested: false, restartOffered: false });
    expect(microphone.calls).not.toContain('stop');
  });

  /** Two Gateway closes, then every attempt refused for capacity until the call gives up. */
  async function refusedOut() {
    const live = await liveCall();
    const { gateway, timers } = live;
    gateway.emit({ type: 'close', reason: 'completed' });
    for (const ms of POLICY.rejoinDelaysMs) { timers.fire(ms); await flush(); take(gateway, 'talk.session.create').reject(noCapacity()); await flush(); }
    return live;
  }

  it('ends in the reconnect-first restart, not a plain failure, when there is still no room after the whole budget', async () => {
    const { owner, gateway, microphone } = await refusedOut();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'failed', sessionKey: KEY, message: GATEWAY_FULL, reconnectSuggested: true, restartOffered: true });
    expect(microphone.calls).toContain('stop');
    expect(gateway.talkListeners.size).toBe(0);
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ rejoinAttempt: 3, rejoinGaveUp: true, outcome: { kind: 'failed', category: 'no-capacity' } });
  });

  it('restarts in the same thread once the connection is replaced', async () => {
    const { owner, gateway } = await refusedOut();
    expect(owner.reconnectStillNeeded()).toBe(true);
    gateway.state.revision += 1;
    expect(owner.reconnectStillNeeded()).toBe(false);
    void owner.start(owner.getSnapshot().sessionKey!, 'Example');
    await flush();
    expect(gateway.first('talk.session.create').params.sessionKey).toBe(KEY);
    expect(owner.getSnapshot()).toMatchObject({ phase: 'connecting', sessionKey: KEY, restartOffered: false, reconnectSuggested: false });
  });

  it('a create the Gateway accepts proves there is room: a later give-up no longer blames capacity', async () => {
    const live = await liveCall();
    const { owner, gateway, timers } = live;
    gateway.emit({ type: 'close', reason: 'completed' });
    timers.fire(101); await flush();
    take(gateway, 'talk.session.create').reject(noCapacity()); await flush();
    for (const [ms, relay] of [[102, 'relay-2'], [103, 'relay-3']] as const) {
      timers.fire(ms); await flush();
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: relay });
      gateway.emit({ type: 'close', reason: 'error' }, relay);
    }
    expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'rejoin-failed', reconnectSuggested: false, restartOffered: true });
  });

  it('a same-thread start during a rejoin adopts the call in progress instead of restarting it', async () => {
    const live = await liveCall();
    const { owner, gateway, timers } = live;
    const { callId } = owner.getSnapshot();
    dropSocket(live); reconnect(live);
    timers.fire(101);
    await flush();
    const again = owner.start(KEY, 'Example › main');
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    gateway.emit({ type: 'ready' }, 'relay-2');
    await flush();
    await again;
    await flush();
    expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', callId });
    expect(gateway.pending('talk.session.create')).toHaveLength(0);
    expect(gateway.pending('talk.session.close')).toHaveLength(0);
  });

  it('records each lost relay and rejoin attempt in :diagnostics voice, never a message', async () => {
    const live = await liveCall();
    dropSocket(live);
    live.timers.fire(101);
    await flush();
    reconnect(live);
    await rejoin(live, 102, 'relay-2');
    // The attempt spent waiting for the connection has no row of its own.
    const rows = voiceUplinkSnapshot().calls;
    expect(rows[0]).toMatchObject({ rejoinAttempt: 2, outcome: null });
    expect(rows[1]).toMatchObject({ rejoinAttempt: 0, outcome: { kind: 'lost', cause: 'disconnected' }, outcomePhase: 'listening' });
    const text = voiceUplinkText(voiceUplinkSnapshot());
    expect(text).toContain('end=lost:disconnected in=listening');
    expect(text).toContain('| rejoin=2');
    // A failed attempt is a row of its own, in the phase the call showed.
    live.gateway.emit({ type: 'close', reason: 'completed' }, 'relay-2');
    live.timers.fire(103);
    await flush();
    await live.gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-3' });
    live.gateway.emit({ type: 'close', reason: 'error' }, 'relay-3');
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ rejoinAttempt: 3, outcome: { kind: 'failed', category: 'closed-before-ready' }, outcomePhase: 'rejoining' });
    expect(voiceUplinkText(voiceUplinkSnapshot())).toContain('rejoin=3 gave-up');
    expect(JSON.stringify(voiceUplinkSnapshot())).not.toContain('relay-');
  });
});

describe('VoiceCallOwner call cues', () => {
  const POLICY: VoiceContinuity = { rejoinDelaysMs: [101, 102, 103], rejoinWindowMs: 5_000, holdMs: 60_000, stableMs: 45_000, idleMs: 900_000 };
  // About 50 ms of PCM16 each, so a cue's own length is measurable on the test clock.
  const READY = 'R'.repeat(3_200);
  const END = 'E'.repeat(3_200);
  const readyPlays = (calls: string[]) => calls.filter(call => call.startsWith(`play:${READY}@`));
  const endPlays = (calls: string[]) => calls.filter(call => call.startsWith(`play:${END}@`));
  const tagOf = (call: string) => { const [generation, sequence] = call.slice(call.lastIndexOf('@') + 1).split('.').map(Number); return { generation: generation!, sequence: sequence! }; };

  async function cueCall({ continuity = POLICY, resumes = true, deferStart = false } = {}) {
    const clock = { t: 0 };
    const gateway = fakeTransport(), microphone = fakeAudio('granted', resumes), timers = manualTimers();
    microphone.startGate.hold = deferStart;
    const starts = [() => microphone.releaseStarts()];
    const owner = new VoiceCallOwner(gateway.transport, microphone.audio, { ...timers.api, now: () => clock.t }, { ready: READY, end: END }, continuity);
    const unwatch = owner.watchConnection();
    const started = owner.start(KEY, 'Example › main');
    await flush();
    await gateway.answer('talk.session.create', CREATED);
    await started;
    gateway.emit({ type: 'ready' });
    await flush();
    return { gateway, microphone, timers, owner, unwatch, clock, starts };
  }
  type Cued = Awaited<ReturnType<typeof cueCall>>;
  /** One captured frame goes out and the Gateway acknowledges it. */
  async function deliver({ gateway, microphone }: Cued) {
    microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0 });
    await gateway.answer('talk.session.appendAudio');
  }
  const settle = ({ timers }: Cued) => timers.fire(CUE_SETTLE_MS);
  /** The engine settles and a captured frame is acknowledged: the cue is due. */
  async function confirm(cued: Cued) { settle(cued); await deliver(cued); await flush(); }
  /** Native playback finished the newest queued chunk. */
  const playedLast = ({ microphone }: Cued, epoch = 1) => {
    const last = microphone.calls.filter(call => call.startsWith('play:')).at(-1)!;
    microphone.emit({ type: 'played', epoch, ...tagOf(last) });
  };

  describe('ready cue', () => {
    it('is queued once, only after capture started, the engine settled and a captured frame was acknowledged', async () => {
      const cued = await cueCall({ deferStart: true });
      const { microphone, starts } = cued;
      // Frames can arrive before the start answer; their acknowledgment confirms delivery but capture is not confirmed started.
      await deliver(cued);
      settle(cued);
      await flush();
      expect(readyPlays(microphone.calls)).toEqual([]);
      starts.splice(0).forEach(resolve => resolve());
      await flush();
      expect(readyPlays(microphone.calls)).toEqual([]);
      settle(cued);
      await flush();
      expect(readyPlays(microphone.calls)).toHaveLength(1);
      await deliver(cued); settle(cued); await flush();
      expect(readyPlays(microphone.calls)).toHaveLength(1);
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ cueQueued: 1, cuePlayed: 0, cueLost: 0 });
      playedLast(cued);
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ cueQueued: 1, cuePlayed: 1, cueLost: 0 });
    });

    it('waits for an acknowledged append, not for Gateway ready and the engine alone', async () => {
      const cued = await cueCall();
      settle(cued);
      await flush();
      expect(readyPlays(cued.microphone.calls)).toEqual([]);
      cued.microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 0, rms: 0 });
      await flush();
      expect(readyPlays(cued.microphone.calls)).toEqual([]);
      await cued.gateway.answer('talk.session.appendAudio');
      expect(readyPlays(cued.microphone.calls)).toHaveLength(1);
    });

    it('waits for a pause in reply speech rather than chiming over it', async () => {
      const cued = await cueCall();
      cued.gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't1' } });
      await confirm(cued);
      expect(readyPlays(cued.microphone.calls)).toEqual([]);
      playedLast(cued);
      expect(readyPlays(cued.microphone.calls)).toHaveLength(1);
    });

    it('survives an early provider clear, turn change, overflow and engine rebuild, replayed once each time and never twice', async () => {
      const cued = await cueCall();
      const { gateway, microphone } = cued;
      await confirm(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(1);
      // A clear for no named turn retires the queue before the cue played.
      gateway.emit({ type: 'clear', talkEvent: {} });
      expect(readyPlays(microphone.calls)).toHaveLength(1);
      settle(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(2);
      // Silent stream audio of one turn, then a new turn: the turn change retires the cue too.
      gateway.emit({ type: 'audio', audioBase64: SILENT_REPLY_CHUNK, talkEvent: { turnId: 't1' } });
      gateway.emit({ type: 'audio', audioBase64: SILENT_REPLY_CHUNK, talkEvent: { turnId: 't2' } });
      settle(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(3);
      // A native overflow of the cue's generation.
      const { generation } = tagOf(readyPlays(microphone.calls).at(-1)!);
      microphone.emit({ type: 'playback-overflow', epoch: 1, generation });
      settle(cued);
      const replayed = readyPlays(microphone.calls);
      expect(replayed).toHaveLength(4);
      expect(tagOf(replayed[3]!).generation).toBeGreaterThan(generation);
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ cueQueued: 4, cueLost: 3, cuePlayed: 0 });
      // Replays are bounded: a fourth loss is not replayed, and later appends do not bring it back.
      gateway.emit({ type: 'clear', talkEvent: {} });
      settle(cued);
      await deliver(cued); settle(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(MAX_CUE_PLAYS);
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ cueQueued: 4, cueLost: 4, cuePlayed: 0 });
    });

    it('after an engine rebuild is replayed only once native playback reopened and the engine settled', async () => {
      const cued = await cueCall();
      const { microphone } = cued;
      await confirm(cued);
      microphone.emit({ type: 'engine', kind: 'restarted', restartId: 5 });
      expect(readyPlays(microphone.calls)).toHaveLength(1);
      settle(cued);
      const ack = microphone.calls.indexOf('ack:5');
      expect(ack).toBeGreaterThan(-1);
      expect(microphone.calls.lastIndexOf(readyPlays(microphone.calls).at(-1)!)).toBeGreaterThan(ack);
      expect(readyPlays(microphone.calls)).toHaveLength(2);
    });

    it('plays again after a hold resume, only once and only for audio sent after the resume', async () => {
      const cued = await cueCall();
      const { gateway, microphone, owner } = cued;
      await confirm(cued);
      playedLast(cued);
      // A frame sent before the hold whose answer arrives after the resume confirms nothing.
      microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: 40, rms: 0 });
      microphone.emit({ type: 'interruption', phase: 'began' });
      microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
      await flush();
      expect(owner.getSnapshot().phase).toBe('listening');
      await gateway.answer('talk.session.appendAudio');
      settle(cued);
      await flush();
      expect(readyPlays(microphone.calls)).toHaveLength(1);
      await deliver(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(2);
      playedLast(cued);
      await deliver(cued); settle(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(2);
    });

    it('plays again after a rejoin, once, for the rejoined relay', async () => {
      const cued = await cueCall();
      const { gateway, microphone, timers, owner } = cued;
      await confirm(cued);
      playedLast(cued);
      gateway.state.status = 'disconnected'; [...gateway.retiredListeners].forEach(listener => listener());
      gateway.state.revision += 1; gateway.state.status = 'connected';
      timers.fire(101);
      await flush();
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
      gateway.emit({ type: 'ready' }, 'relay-2');
      await flush();
      expect(owner.getSnapshot().phase).toBe('listening');
      expect(readyPlays(microphone.calls)).toHaveLength(1);
      await confirm(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(2);
      playedLast(cued, 2);
      await deliver(cued); settle(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(2);
      expect(endPlays(microphone.calls)).toEqual([]);
    });
  });

  describe('end cue', () => {
    /** The end cue was queued and the microphone is still on; its completion releases it. */
    const expectEndCueThenStop = async (cued: Cued) => {
      const { microphone } = cued;
      expect(endPlays(microphone.calls)).toHaveLength(1);
      expect(microphone.calls.slice(microphone.calls.indexOf(endPlays(microphone.calls)[0]!))).not.toContain('stop');
      playedLast(cued, microphone.epochs.at(-1));
      await flush();
      expect(microphone.calls.at(-1)).toBe('stop');
      expect(microphone.calls.filter(call => call === 'stop')).toHaveLength(1);
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ endCue: 'played' });
    };

    it('plays on a local hang-up through the call output, after its reply audio is flushed, before the microphone is released', async () => {
      const cued = await cueCall();
      await confirm(cued);
      playedLast(cued);
      cued.gateway.emit({ type: 'audio', audioBase64: SILENT_REPLY_CHUNK, talkEvent: { turnId: 't1' } });
      const ended = cued.owner.end();
      await flush();
      const after = plays(cued.microphone.calls).slice(-2);
      expect(after[0]).toMatch(/^flush@/u);
      // Past every generation the call used, so nothing of the reply plays with it.
      expect(after[1]!.startsWith(`play:${END}@`)).toBe(true);
      expect(tagOf(after[1]!)).toEqual({ generation: Number(after[0]!.slice('flush@'.length)) + 1, sequence: 1 });
      await expectEndCueThenStop(cued);
      await cued.gateway.answer('talk.session.close');
      await ended;
      expect(cued.owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'user' });
    });

    it('plays when the Gateway closes the call, when a failure ends it and when its thread is removed', async () => {
      const closed = await cueCall({ continuity: NO_CONTINUITY });
      closed.gateway.emit({ type: 'close', reason: 'completed' });
      expect(closed.owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'gateway-closed' });
      await expectEndCueThenStop(closed);

      const failed = await cueCall({ continuity: NO_CONTINUITY });
      failed.gateway.emit({ type: 'error', message: 'Relay failed.' });
      expect(failed.owner.getSnapshot().phase).toBe('failed');
      await expectEndCueThenStop(failed);

      const removed = await cueCall();
      removed.owner.observe({ threadPresent: () => false });
      await flush();
      await expectEndCueThenStop(removed);
      await removed.gateway.answer('talk.session.close');
      expect(removed.owner.getSnapshot().endReason).toBe('thread-removed');
    });

    it('plays when a lost call gives up rejoining, through the engine its last relay kept', async () => {
      const cued = await cueCall();
      const { gateway, microphone, timers, owner } = cued;
      gateway.state.status = 'disconnected'; [...gateway.retiredListeners].forEach(listener => listener());
      expect(microphone.calls).not.toContain('stop');
      for (const ms of POLICY.rejoinDelaysMs) { timers.fire(ms); await flush(); }
      expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'rejoin-failed' });
      await expectEndCueThenStop(cued);
    });

    it('does not play on a selected-thread change, a rejoin, a superseded start or a call moved to another thread', async () => {
      const cued = await cueCall();
      const { gateway, microphone, timers, owner } = cued;
      // Selecting threads re-observes the registry and may re-start the same thread: the call carries on.
      owner.observe({ threadPresent: () => true });
      await owner.start(KEY, 'Example › main');
      await flush();
      gateway.state.status = 'disconnected'; [...gateway.retiredListeners].forEach(listener => listener());
      gateway.state.revision += 1; gateway.state.status = 'connected';
      timers.fire(101);
      await flush();
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
      gateway.emit({ type: 'ready' }, 'relay-2');
      await flush();
      expect(owner.getSnapshot().phase).toBe('listening');
      // Moved to another thread: the call ends at once and the new call's ready cue says it is live.
      const moved = owner.start(OTHER, 'Other');
      await flush();
      await gateway.answer('talk.session.close');
      await flush();
      // Superseded before it was live by a start back in the first thread.
      const back = owner.start(THIRD, 'Third');
      await flush();
      if (gateway.pending('talk.session.create').length) await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-3' });
      await moved;
      await flush();
      if (gateway.pending('talk.session.close').length) await gateway.answer('talk.session.close');
      if (gateway.pending('talk.session.create').length) await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-4' });
      await back;
      await flush();
      expect(owner.getSnapshot().sessionKey).toBe(THIRD);
      expect(endPlays(microphone.calls)).toEqual([]);
      // This test's four relays: the first, its rejoin, the moved call's superseded start and the third thread's call.
      const rows = voiceUplinkSnapshot().calls.slice(0, 4);
      expect(rows.map(call => call.outcome)).toEqual([null, { kind: 'superseded' }, { kind: 'switched' }, { kind: 'lost', cause: 'disconnected' }]);
      expect(rows.map(call => call.endCue)).toEqual([null, null, null, null]);
    });

    it('releases the microphone after a bounded wait when the cue never completes, and a new call stops it at once', async () => {
      const cued = await cueCall();
      const { microphone, timers, owner, gateway } = cued;
      void owner.end();
      await flush();
      expect(endPlays(microphone.calls)).toHaveLength(1);
      expect(microphone.calls).not.toContain('stop');
      timers.fire(END_CUE_WAIT_MS);
      expect(microphone.calls.at(-1)).toBe('stop');
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ endCue: 'timeout' });
      await gateway.answer('talk.session.close');

      const next = await cueCall();
      void next.owner.end();
      await flush();
      await next.gateway.answer('talk.session.close');
      expect(next.microphone.calls).not.toContain('stop');
      // A new call before the cue finished: the old engine stops before the new one starts.
      const again = next.owner.start(KEY, 'Example › main');
      await flush();
      expect(next.microphone.calls.filter(call => call === 'stop')).toHaveLength(1);
      await next.gateway.answer('talk.session.create', CREATED);
      await again;
      next.gateway.emit({ type: 'ready' });
      await flush();
      expect(next.microphone.calls.lastIndexOf('start')).toBeGreaterThan(next.microphone.calls.indexOf('stop'));
      next.timers.fire(END_CUE_WAIT_MS);
      expect(next.microphone.calls.filter(call => call === 'stop')).toHaveLength(1);
      expect(voiceUplinkSnapshot().calls[1]).toMatchObject({ endCue: 'cut' });
    });

    it('is skipped, stopping at once, when the engine is not there to play it: held for other audio or stopped natively', async () => {
      const held = await cueCall();
      held.microphone.emit({ type: 'interruption', phase: 'began' });
      void held.owner.end();
      await flush();
      expect(endPlays(held.microphone.calls)).toEqual([]);
      expect(held.microphone.calls.at(-1)).toBe('stop');
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ endCue: 'skipped' });

      // Held while rejoining, between relays and with an attempt in flight: the system has the audio session.
      for (const inFlight of [false, true]) {
        const rejoining = await cueCall();
        const { gateway, microphone, timers, owner } = rejoining;
        gateway.state.status = 'disconnected'; [...gateway.retiredListeners].forEach(listener => listener());
        if (inFlight) { gateway.state.revision += 1; gateway.state.status = 'connected'; timers.fire(101); await flush(); expect(gateway.pending('talk.session.create')).toHaveLength(1); }
        microphone.emit({ type: 'interruption', phase: 'began' });
        expect(owner.getSnapshot().phase).toBe('held');
        void owner.end();
        await flush();
        expect(endPlays(microphone.calls)).toEqual([]);
        expect(microphone.calls.at(-1)).toBe('stop');
      }

      const stopped = await cueCall();
      stopped.microphone.emit({ type: 'engine', kind: 'failed', message: 'Audio services were reset.' });
      expect(stopped.owner.getSnapshot().phase).toBe('failed');
      expect(endPlays(stopped.microphone.calls)).toEqual([]);
      expect(stopped.microphone.calls.at(-1)).toBe('stop');
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ endCue: 'skipped' });
    });
  });

  describe('review round 2', () => {
    const dropSocket = ({ gateway }: Cued) => { gateway.state.status = 'disconnected'; [...gateway.retiredListeners].forEach(listener => listener()); };
    const reconnect = ({ gateway }: Cued) => { gateway.state.revision += 1; gateway.state.status = 'connected'; };
    /** A live call whose ready cue was heard. */
    async function heardCall(options: Parameters<typeof cueCall>[0] = {}) {
      const cued = await cueCall(options);
      await confirm(cued);
      cued.microphone.heardAll();
      return cued;
    }
    /** The socket drops and comes back; the first rejoin attempt is created as `relay` and attached, waiting for ready. */
    async function rejoinAttempt(cued: Cued, relay = 'relay-2') {
      dropSocket(cued); reconnect(cued);
      cued.timers.fire(101);
      await flush();
      await cued.gateway.answer('talk.session.create', { ...CREATED, relaySessionId: relay });
    }
    const stops = (calls: string[]) => calls.filter(call => call === 'stop').length;
    const endCues = () => voiceUplinkSnapshot().calls.map(call => call.endCue).filter(result => result !== null);

    it('B1: owners of one engine share its release, so an end cue pending on one never stops the other\'s new call', async () => {
      const first = await heardCall();
      const { gateway, microphone, timers, clock } = first;
      void first.owner.end();
      await flush();
      await gateway.answer('talk.session.close');
      expect(endPlays(microphone.calls)).toHaveLength(1);
      // The shell remounts and its new owner starts a call on the same engine before the cue finished.
      const second = new VoiceCallOwner(gateway.transport, microphone.audio, { ...timers.api, now: () => clock.t }, { ready: READY, end: END }, POLICY);
      const started = second.start(OTHER, 'Other');
      await flush();
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
      await started;
      gateway.emit({ type: 'ready' }, 'relay-2');
      await flush();
      expect(second.getSnapshot().phase).toBe('listening');
      const restarted = microphone.calls.lastIndexOf('start');
      expect(microphone.calls.lastIndexOf('stop')).toBeLessThan(restarted);
      timers.fire(END_CUE_WAIT_MS);
      await flush();
      expect(microphone.calls.slice(restarted)).not.toContain('stop');
      expect(microphone.native.running).toBe(true);
    });

    it('B1: a silent end (shell unmount, owner replaced) plays no end cue and releases the microphone at once', async () => {
      const cued = await heardCall();
      void cued.owner.end('user', false);
      await flush();
      expect(endPlays(cued.microphone.calls)).toEqual([]);
      expect(cued.microphone.calls.at(-1)).toBe('stop');
    });

    it('B2: a rejoin attempt that fails after the call was moved to another thread plays no end cue', async () => {
      const cued = await heardCall();
      const { gateway, timers, owner, microphone } = cued;
      dropSocket(cued); reconnect(cued);
      timers.fire(101);
      await flush();
      const moved = owner.start(OTHER, 'Other');
      await flush();
      // The rejoin's create is refused while the move waits behind it.
      const create = gateway.first('talk.session.create');
      gateway.requests.splice(gateway.requests.indexOf(create), 1);
      create.reject(refusal('Talk is unavailable.', 'UNAVAILABLE'));
      await flush();
      // The move's start waits behind the failed attempt, then reads the route and asks for admission.
      await flush(); await flush();
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-3' });
      await moved;
      gateway.emit({ type: 'ready' }, 'relay-3');
      await flush();
      expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', sessionKey: OTHER });
      expect(endPlays(microphone.calls)).toEqual([]);
      expect(voiceUplinkSnapshot().calls.slice(0, 3).map(call => call.endCue)).toEqual([null, null, null]);
    });

    it('B2: a Gateway close or a rejoin give-up landing between a move and its start plays no end cue, and a hang-up still does', async () => {
      const closed = await heardCall();
      const toOther = closed.owner.start(OTHER, 'Other');
      closed.gateway.emit({ type: 'close', reason: 'completed' });
      await flush();
      expect(endPlays(closed.microphone.calls)).toEqual([]);
      await closed.gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
      await toOther;

      const gaveUp = await heardCall({ continuity: { ...POLICY, rejoinWindowMs: 2_000 } });
      dropSocket(gaveUp);
      const moved = gaveUp.owner.start(OTHER, 'Other');
      gaveUp.timers.fire(2_000);
      await flush();
      expect(endPlays(gaveUp.microphone.calls)).toEqual([]);
      if (gaveUp.gateway.pending('talk.session.create').length) await gaveUp.gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
      await moved;

      // A hang-up after a move was asked for but before it ran cancels the move: the call ends with its cue.
      const hungUp = await heardCall();
      const cancelled = hungUp.owner.start(OTHER, 'Other');
      const ended = hungUp.owner.end();
      await flush();
      expect(endPlays(hungUp.microphone.calls)).toHaveLength(1);
      await hungUp.gateway.answer('talk.session.close');
      await Promise.all([ended, cancelled]);
    });

    it('B3: a call held, lost and resumed between relays plays its end cue on a hang-up, through the rebuilt engine', async () => {
      const cued = await heardCall();
      const { microphone, owner } = cued;
      microphone.emit({ type: 'interruption', phase: 'began' });
      dropSocket(cued);
      microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
      await flush();
      expect(owner.getSnapshot().phase).toBe('rejoining');
      void owner.end();
      await flush();
      expect(endPlays(microphone.calls)).toHaveLength(1);
      microphone.heardAll();
      await flush();
      expect(microphone.calls.at(-1)).toBe('stop');
      expect(endCues()[0]).toBe('played');
    });

    it('B3: a rebuild nobody acknowledged between relays is acknowledged before the end cue, so native plays it', async () => {
      const cued = await heardCall();
      const { microphone, owner, gateway, timers } = cued;
      dropSocket(cued);
      microphone.emit({ type: 'engine', kind: 'restarted', restartId: 7 });
      // A rejoin attempt attaches and hears the next rebuild, acknowledging it for its own epoch, which has not started.
      reconnect(cued);
      timers.fire(101);
      await flush();
      microphone.emit({ type: 'engine', kind: 'restarted', restartId: 8 });
      expect(microphone.native.awaiting).toBe(8);
      void owner.end();
      await flush();
      if (gateway.pending('talk.session.create').length) await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
      expect(endPlays(microphone.calls)).toHaveLength(1);
      microphone.heardAll();
      await flush();
      expect(microphone.calls.at(-1)).toBe('stop');
      expect(endCues()[0]).toBe('played');
    });

    it('B4: a rebuild before a rejoined relay is ready never lets its ready cue go before its engine starts and settles', async () => {
      const cued = await heardCall();
      const { microphone, gateway } = cued;
      await rejoinAttempt(cued);
      microphone.emit({ type: 'engine', kind: 'restarted', restartId: 9 });
      settle(cued);
      microphone.startGate.hold = true;
      gateway.emit({ type: 'ready' }, 'relay-2');
      await flush();
      await deliver(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(1);
      microphone.releaseStarts();
      await flush();
      expect(readyPlays(microphone.calls)).toHaveLength(1);
      settle(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(2);
    });

    it('B4: a rejoined relay held and resumed while its engine start is in flight still plays its ready cue', async () => {
      const cued = await heardCall();
      const { microphone, gateway, owner } = cued;
      await rejoinAttempt(cued);
      microphone.startGate.hold = true;
      gateway.emit({ type: 'ready' }, 'relay-2');
      await flush();
      microphone.emit({ type: 'interruption', phase: 'began' });
      microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
      await flush();
      microphone.releaseStarts();
      await flush();
      expect(owner.getSnapshot().phase).toBe('listening');
      await deliver(cued);
      settle(cued);
      expect(readyPlays(microphone.calls)).toHaveLength(2);
    });

    it('S5: an interruption between relays that cannot hold ends the call without an end cue', async () => {
      const cued = await heardCall({ continuity: { ...POLICY, holdMs: 0 } });
      dropSocket(cued);
      expect(cued.owner.getSnapshot().phase).toBe('rejoining');
      cued.microphone.emit({ type: 'interruption', phase: 'began' });
      await flush();
      expect(cued.owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'interrupted' });
      expect(endPlays(cued.microphone.calls)).toEqual([]);
      expect(cued.microphone.calls.at(-1)).toBe('stop');
    });

    it('S6: a ready cue retired after its length but before native confirmed it played is replayed', async () => {
      const cued = await cueCall();
      await confirm(cued);
      cued.clock.t += 300;
      cued.gateway.emit({ type: 'clear', talkEvent: {} });
      settle(cued);
      expect(readyPlays(cued.microphone.calls)).toHaveLength(2);
      expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ cueQueued: 2, cuePlayed: 0, cueLost: 1 });
    });

    it('S7: an interruption, a rebuild or a native stop during the end cue releases the microphone at once', async () => {
      const events: VoiceAudioEvent[] = [{ type: 'interruption', phase: 'began' }, { type: 'engine', kind: 'restarted', restartId: 11 }, { type: 'engine', kind: 'failed', message: 'Audio services were reset.' }];
      for (const event of events) {
        const cued = await heardCall();
        void cued.owner.end();
        await flush();
        expect(endPlays(cued.microphone.calls)).toHaveLength(1);
        expect(cued.microphone.calls).not.toContain('stop');
        cued.microphone.emit(event);
        expect(cued.microphone.calls.at(-1)).toBe('stop');
        expect(endCues()[0]).toBe('lost');
      }
    });

    it('S8: a hang-up while a rejoined relay starts its engine plays the end cue on the epoch the engine switched to', async () => {
      const cued = await heardCall();
      const { microphone, gateway, owner } = cued;
      await rejoinAttempt(cued);
      microphone.startGate.hold = true;
      gateway.emit({ type: 'ready' }, 'relay-2');
      await flush();
      void owner.end();
      await flush();
      expect(endPlays(microphone.calls)).toHaveLength(1);
      microphone.heardAll();
      await flush();
      expect(microphone.calls.at(-1)).toBe('stop');
      expect(endCues()[0]).toBe('played');
      microphone.releaseStarts();
      await flush();
      expect(stops(microphone.calls)).toBe(1);
    });

    it('N10: a late resume from a replaced owner\'s ended call cannot stop the newer owner\'s call', async () => {
      const first = await heardCall();
      const { microphone, gateway, timers, clock } = first;
      let resumed = () => undefined as void;
      microphone.audio.resumeAfterInterruption = () => new Promise(resolve => { resumed = () => resolve({ resumed: true, route: 'built-in-mic>speaker' }); });
      microphone.emit({ type: 'interruption', phase: 'began' });
      microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
      await flush();
      void first.owner.end('user', false);
      await flush();
      await gateway.answer('talk.session.close');
      const second = new VoiceCallOwner(gateway.transport, microphone.audio, { ...timers.api, now: () => clock.t }, { ready: READY, end: END }, POLICY);
      const started = second.start(OTHER, 'Other');
      await flush();
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
      await started;
      gateway.emit({ type: 'ready' }, 'relay-2');
      await flush();
      const before = stops(microphone.calls);
      resumed();
      await flush();
      expect(stops(microphone.calls)).toBe(before);
      expect(second.getSnapshot().phase).toBe('listening');
    });

    it('F5: the fake engine, like the native one, resumes only the latest interruption, and only once the system advised it', async () => {
      const microphone = fakeAudio('granted', true);
      await microphone.audio.start(1);
      microphone.emit({ type: 'interruption', phase: 'began' });
      await expect(microphone.audio.resumeAfterInterruption!(1)).resolves.toEqual({ resumed: false });
      microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: false });
      await expect(microphone.audio.resumeAfterInterruption!(1)).resolves.toEqual({ resumed: false });
      microphone.emit({ type: 'interruption', phase: 'began' });
      microphone.emit({ type: 'interruption', phase: 'ended', shouldResume: true });
      await expect(microphone.audio.resumeAfterInterruption!(1)).resolves.toEqual({ resumed: false });
      await expect(microphone.audio.resumeAfterInterruption!(2)).resolves.toMatchObject({ resumed: true });
      expect(microphone.native.interruption).toBe('none');
    });
    it('F1: a rejoin queued just before a move to another thread creates nothing for the old thread and plays no end cue', async () => {
      const cued = await heardCall();
      const { gateway, timers, owner, microphone } = cued;
      dropSocket(cued); reconnect(cued);
      timers.fire(101);
      const moved = owner.start(OTHER, 'Other');
      await flush(); await flush();
      expect(gateway.pending('talk.session.create').map(request => request.params.sessionKey)).toEqual([OTHER]);
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-3' });
      await moved;
      gateway.emit({ type: 'ready' }, 'relay-3');
      await flush();
      expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', sessionKey: OTHER });
      expect(endPlays(microphone.calls)).toEqual([]);
    });

    it('F2: a cold engine start that fails while the end cue waits releases the microphone at once, recorded as lost', async () => {
      const cued = await cueCall({ deferStart: true });
      const { microphone, owner } = cued;
      void owner.end();
      await flush();
      expect(endPlays(microphone.calls)).toHaveLength(1);
      expect(microphone.calls).not.toContain('stop');
      microphone.failStarts(new Error('Session activation failed.'));
      await flush();
      expect(microphone.calls.at(-1)).toBe('stop');
      expect(endCues()[0]).toBe('lost');
    });

    it('F4: a rebuild the live relay acknowledged is not acknowledged again before the end cue', async () => {
      const cued = await heardCall();
      const { microphone, owner } = cued;
      microphone.emit({ type: 'engine', kind: 'restarted', restartId: 12 });
      void owner.end();
      await flush();
      expect(endPlays(microphone.calls)).toHaveLength(1);
      expect(microphone.calls.filter(call => call === 'ack:12')).toHaveLength(1);
    });
  });
});

describe('VoiceCallOwner idle limit', () => {
  const MIN = 60_000;
  const END = 'E'.repeat(3_200);
  const MESSAGE = 'Live Voice ended after 15 minutes with no speech.';
  const RUN = 'talk-realtime-relay-consult-1';

  /** A monotonic clock whose timers can also run late, as they do when the app is held up or suspended. */
  function idleTimers() {
    const timers = new Map<number, { run: () => void; due: number }>();
    let next = 0, now = 0;
    const api: VoiceTimers = { now: () => now, setTimeout: (run, ms) => { next += 1; timers.set(next, { run, due: now + ms }); return next; }, clearTimeout: handle => { timers.delete(handle as number); } };
    const runFor = async (ms: number) => {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.due <= end).sort((a, b) => a[1].due - b[1].due)[0];
        if (!due) break;
        timers.delete(due[0]); now = Math.max(now, due[1].due); due[1].run(); await flush();
      }
      now = end;
    };
    /** No timer runs for `ms`; then every overdue one does. */
    const suspendFor = async (ms: number) => { now += ms; await runFor(0); };
    return { api, runFor, suspendFor, pending: () => timers.size };
  }

  async function idleCall() {
    const gateway = fakeTransport(), microphone = fakeAudio('granted', true), clock = idleTimers();
    const owner = new VoiceCallOwner(gateway.transport, microphone.audio, clock.api, { end: END }, VOICE_CONTINUITY);
    owner.watchConnection();
    const started = owner.start(KEY, 'Example › main');
    await flush();
    await gateway.answer('talk.session.create', CREATED);
    await started;
    gateway.emit({ type: 'ready' });
    await flush();
    let relays = 1, relay = RELAY;
    const says = (text: string, final = false) => gateway.emit({ type: 'transcript', role: 'user', text, final }, relay);
    const speaks = () => gateway.emit({ type: 'audio', audioBase64: SPEECH_REPLY_CHUNK, talkEvent: { turnId: 't1' } }, relay);
    /** The Gateway closes the relay, as at its 30-minute limit, and the call rejoins in a new one. */
    const rejoin = async () => {
      gateway.emit({ type: 'close', reason: 'completed' }, relay);
      expect(owner.getSnapshot().phase).toBe('rejoining');
      await clock.runFor(250);
      relays += 1; relay = `relay-${relays}`;
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: relay });
      gateway.emit({ type: 'ready' }, relay);
      await flush();
      expect(owner.getSnapshot().phase).toBe('listening');
    };
    const consult = (kind: 'start' | 'end', recovered = false) =>
      [...gateway.consultListeners].forEach(listener => listener({ runId: RUN, sessionKey: KEY, kind, ...(recovered ? { recovered: true as const } : {}) }));
    const live = () => !['ending', 'ended', 'failed'].includes(owner.getSnapshot().phase);
    /** The limit ended the call: the relay is closed, the engine and microphone released, and a restart offered in its thread. */
    const expectIdleEnd = async (sessionKey = KEY) => {
      if (gateway.pending('talk.session.close').length) await gateway.answer('talk.session.close');
      microphone.heardAll();
      expect(owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'idle', message: MESSAGE, restartOffered: true, reconnectSuggested: false, sessionKey });
      expect(microphone.calls.at(-1)).toBe('stop');
      expect(gateway.consultListeners.size).toBe(0);
      expect(gateway.talkListeners.size).toBe(0);
      await clock.runFor(10 * MIN);
      expect(gateway.pending('talk.session.create')).toHaveLength(0);
      expect(clock.pending()).toBe(0);
    };
    return { gateway, microphone, clock, owner, says, speaks, rejoin, consult, live, expectIdleEnd, relay: () => relay };
  }

  it('fifteen minutes of silence end the call like a hang-up: relay closed, end chime, microphone released, no rejoin', async () => {
    const { owner, gateway, microphone, clock, live, expectIdleEnd } = await idleCall();
    await clock.runFor(15 * MIN - 1);
    expect(live()).toBe(true);
    await clock.runFor(1);
    expect(owner.getSnapshot().phase).toBe('ending');
    expect(gateway.first('talk.session.close').params).toEqual({ sessionId: RELAY, disposition: 'detach' });
    expect(microphone.calls.at(-1)).toMatch(new RegExp(`^play:${END}@`, 'u'));
    const row = voiceUplinkSnapshot().calls[0]!;
    expect([row.outcome, row.outcomePhase]).toEqual([{ kind: 'idle' }, 'listening']);
    expect(voiceUplinkText(voiceUplinkSnapshot())).toContain('end=idle in=listening');
    expect(voiceDropDetail(row)).toBeNull();
    await expectIdleEnd();
  });

  it('the notice says the limit the app really has', () => { expect(VOICE_CONTINUITY.idleMs).toBe(15 * MIN); });

  it.each([
    ['a word from the user', (call: Awaited<ReturnType<typeof idleCall>>) => call.says('Yes')],
    ['a whole line with no partial first', (call: Awaited<ReturnType<typeof idleCall>>) => call.says('Yes.', true)],
    ['audible agent speech', (call: Awaited<ReturnType<typeof idleCall>>) => { call.speaks(); call.microphone.heardAll(); }],
  ])('%s starts the fifteen minutes again', async (_label, speak) => {
    const call = await idleCall();
    await call.clock.runFor(14 * MIN);
    speak(call);
    await call.clock.runFor(15 * MIN - 1);
    expect(call.live()).toBe(true);
    await call.clock.runFor(1);
    await call.expectIdleEnd();
  });

  it('the fifteen minutes run from the end of the agent\'s speech, not its start', async () => {
    const { microphone, speaks, clock, live, expectIdleEnd } = await idleCall();
    speaks();
    await clock.runFor(2_000);
    microphone.heardAll();
    await clock.runFor(15 * MIN - 1);
    expect(live()).toBe(true);
    await clock.runFor(1);
    await expectIdleEnd();
  });

  it('an agent that talks without a pause for longer than the limit is not cut off', async () => {
    const { microphone, speaks, clock, live } = await idleCall();
    speaks();
    for (let second = 1; second <= 16 * 60; second += 1) {
      await clock.runFor(1_000);
      // The next chunk is queued before the last one has played, so the reply is never over.
      speaks();
      microphone.emit({ type: 'played', epoch: 1, generation: 0, sequence: second });
    }
    expect(live()).toBe(true);
  });

  it('noise is not speech: levels, silent reply audio, sound tags, punctuation and the agent\'s caption leave the clock alone', async () => {
    const { gateway, microphone, says, clock, live, expectIdleEnd } = await idleCall();
    for (let minute = 1; minute < 15; minute += 1) {
      await clock.runFor(MIN);
      microphone.emit({ type: 'frame', audioBase64: 'AAAA', timestampMs: minute, rms: 0.4 });
      await gateway.answer('talk.session.appendAudio');
      gateway.emit({ type: 'audio', audioBase64: SILENT_REPLY_CHUNK, talkEvent: { turnId: 't1' } }); microphone.heardAll();
      gateway.emit({ type: 'transcript', role: 'assistant', text: 'Hello', final: true });
      for (const part of ['[', 'background noise', ']', ' … ']) says(part);
      says('(typing)', true);
    }
    await clock.runFor(MIN - 1);
    expect(live()).toBe(true);
    await clock.runFor(1);
    await expectIdleEnd();
  });

  it('several rejoins, a ready chime and a late final for words already heard do not reset the clock', async () => {
    const { owner, says, rejoin, clock, live, expectIdleEnd } = await idleCall();
    const { callId } = owner.getSnapshot();
    says('Thanks');
    for (let count = 0; count < 3; count += 1) {
      await clock.runFor(4 * MIN - 250);
      // OpenClaw finishes the transcript only when it closes the relay.
      if (count === 0) says('Thanks.', true);
      await rejoin();
    }
    expect(owner.getSnapshot().callId).toBe(callId);
    await clock.runFor(3 * MIN - 1);
    expect(live()).toBe(true);
    await clock.runFor(1);
    await expectIdleEnd();
  });

  it('work still running keeps the call through rejoins, and its end gives a full fifteen minutes', async () => {
    const { consult, rejoin, clock, live, expectIdleEnd } = await idleCall();
    await clock.runFor(14 * MIN);
    consult('start');
    await clock.runFor(16 * MIN);
    await rejoin();
    // The new relay has seen nothing of the run; the call still knows it.
    await clock.runFor(40 * MIN);
    expect(live()).toBe(true);
    consult('end');
    await clock.runFor(15 * MIN - 1);
    expect(live()).toBe(true);
    await clock.runFor(1);
    await expectIdleEnd();
  });

  it('a recovered end counts as the end of the work', async () => {
    const { consult, clock, live, expectIdleEnd } = await idleCall();
    consult('start');
    await clock.runFor(20 * MIN);
    consult('end', true);
    await clock.runFor(15 * MIN - 1);
    expect(live()).toBe(true);
    await clock.runFor(1);
    await expectIdleEnd();
  });

  it('work whose end never comes holds the call for a bounded time only', async () => {
    const { consult, clock, live, expectIdleEnd } = await idleCall();
    consult('start');
    await clock.runFor(LOST_WORK_MS - 1);
    expect(live()).toBe(true);
    await clock.runFor(15 * MIN + REPLY_GRACE_MS + 1);
    await expectIdleEnd();
  });

  it('work in another thread does not hold the call', async () => {
    const { gateway, clock, expectIdleEnd } = await idleCall();
    [...gateway.consultListeners].forEach(listener => listener({ runId: RUN, sessionKey: OTHER, kind: 'start' }));
    await clock.runFor(15 * MIN);
    await expectIdleEnd();
  });

  it('a reply awaited at the limit gets a moment to be heard, once', async () => {
    for (const heard of [true, false]) {
      const { gateway, microphone, speaks, clock, live, expectIdleEnd } = await idleCall();
      const work = () => gateway.emit({ type: 'toolCall', name: 'openclaw_agent_consult' });
      await clock.runFor(15 * MIN - 1_000);
      work();
      await clock.runFor(2_000);
      expect(live()).toBe(true);
      if (heard) {
        speaks(); microphone.heardAll();
        await clock.runFor(15 * MIN - 1);
        expect(live()).toBe(true);
        await clock.runFor(1);
      } else {
        // Asking again and again without a word cannot keep the call.
        for (let elapsed = 0; elapsed < REPLY_GRACE_MS; elapsed += 1_000) { work(); await clock.runFor(1_000); }
      }
      await expectIdleEnd();
    }
  });

  it('expires between relays and while an attempt is in flight, and the late relay is closed', async () => {
    const between = await idleCall();
    await between.clock.runFor(15 * MIN - 100);
    between.gateway.emit({ type: 'close', reason: 'completed' });
    expect(between.owner.getSnapshot().phase).toBe('rejoining');
    await between.clock.runFor(100);
    // No relay is left to record the end on, so the last one is marked.
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ outcome: { kind: 'lost', cause: 'gateway-closed' }, endedIdle: true });
    expect(voiceUplinkText(voiceUplinkSnapshot())).toContain('| idle-ended');
    await between.expectIdleEnd();

    const inFlight = await idleCall();
    await inFlight.clock.runFor(15 * MIN - 1_000);
    inFlight.gateway.emit({ type: 'close', reason: 'completed' });
    await inFlight.clock.runFor(1_000);
    expect(inFlight.owner.getSnapshot()).toMatchObject({ phase: 'ended', endReason: 'idle' });
    expect(voiceUplinkSnapshot().calls[0]).toMatchObject({ outcome: { kind: 'idle' }, outcomePhase: 'rejoining' });
    await inFlight.gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    expect(inFlight.gateway.first('talk.session.close').params.sessionId).toBe('relay-2');
    await inFlight.expectIdleEnd();
  });

  it('expires while other audio holds the call', async () => {
    const { owner, microphone, clock, expectIdleEnd } = await idleCall();
    await clock.runFor(15 * MIN - 10_000);
    microphone.emit({ type: 'interruption', phase: 'began' });
    expect(owner.getSnapshot().phase).toBe('held');
    await clock.runFor(10_000);
    await expectIdleEnd();
  });

  it('a timer that runs late ends the call at once, but not when there was speech since it was set', async () => {
    const late = await idleCall();
    await late.clock.runFor(14 * MIN);
    await late.clock.suspendFor(20 * MIN);
    await late.expectIdleEnd();

    const spoken = await idleCall();
    await spoken.clock.runFor(14 * MIN);
    spoken.says('One more thing');
    await spoken.clock.suspendFor(10 * MIN);
    expect(spoken.live()).toBe(true);
    await spoken.clock.runFor(5 * MIN - 1);
    expect(spoken.live()).toBe(true);
    await spoken.clock.runFor(1);
    await spoken.expectIdleEnd();
  });

  it('a hang-up leaves no timer, and the next call starts its own fifteen minutes', async () => {
    const { owner, gateway, microphone, clock, live } = await idleCall();
    await clock.runFor(14 * MIN);
    const ended = owner.end('user');
    await gateway.answer('talk.session.close');
    microphone.heardAll();
    await ended;
    expect(clock.pending()).toBe(0);
    const started = owner.start(KEY, 'Example › main');
    await flush();
    await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
    await started;
    gateway.emit({ type: 'ready' }, 'relay-2');
    await clock.runFor(15 * MIN - 1);
    expect(live()).toBe(true);
    await clock.runFor(1);
    expect(owner.getSnapshot().phase).toBe('ending');
  });

  it('moving the call to another thread shows the user is there: a whole limit starts, the old timer goes and the restart is offered there', async () => {
    for (const working of [false, true]) {
      const { owner, gateway, clock, consult, live, expectIdleEnd } = await idleCall();
      await clock.runFor(10 * MIN);
      // Work going on at the move belongs to the thread left behind.
      if (working) consult('start');
      const moved = owner.start(OTHER, 'Other');
      await flush();
      await gateway.answer('talk.session.close');
      await gateway.answer('talk.session.create', { ...CREATED, relaySessionId: 'relay-2' });
      await moved;
      gateway.emit({ type: 'ready' }, 'relay-2');
      await flush();
      expect(owner.getSnapshot()).toMatchObject({ phase: 'listening', sessionKey: OTHER });
      // The relay's pulse, its stability window and one idle clock.
      expect(clock.pending()).toBe(3);
      await clock.runFor(15 * MIN - 1);
      expect(live()).toBe(true);
      await clock.runFor(1);
      await expectIdleEnd(OTHER);
    }
  });

  it('work that ends without its start having been seen still starts a whole limit, so its result can be heard', async () => {
    const { clock, consult, live, expectIdleEnd } = await idleCall();
    await clock.runFor(15 * MIN - 5_000);
    consult('end');
    await clock.runFor(15 * MIN - 1);
    expect(live()).toBe(true);
    await clock.runFor(1);
    await expectIdleEnd();
  });

  it('starting again in the same thread keeps the call and starts a whole limit', async () => {
    const { owner, clock, live, expectIdleEnd } = await idleCall();
    await clock.runFor(10 * MIN);
    await owner.start(KEY, 'Example › main');
    await clock.runFor(15 * MIN - 1);
    expect(live()).toBe(true);
    await clock.runFor(1);
    await expectIdleEnd();
  });
});
