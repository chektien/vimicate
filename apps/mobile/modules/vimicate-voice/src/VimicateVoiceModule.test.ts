import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ calls: [] as string[], withAcknowledgment: true, withResume: false, listeners: new Map<string, (event: Record<string, unknown>) => void>() }));
vi.mock('expo', () => ({
  NativeModule: class {},
  requireOptionalNativeModule: () => {
    const module: Record<string, unknown> = {
      start: async (epoch: number) => { native.calls.push(`start:${epoch}`); return { route: 'built-in-mic>speaker' }; },
      stop: async () => { native.calls.push('stop'); },
      acknowledgeRestart: async (epoch: number, id: number) => { native.calls.push(`ack:${epoch}:${id}`); },
      addListener: (name: string, listener: (event: Record<string, unknown>) => void) => { native.listeners.set(name, listener); return { remove: () => { native.listeners.delete(name); } }; },
      resumeAfterInterruption: async (id: number) => { native.calls.push(`resume:${id}`); return id === 0 ? { resumed: false } : { resumed: true, route: 'built-in-mic>speaker' }; },
    };
    module.startAcknowledgingRestarts = async (epoch: number) => { native.calls.push(`start+ack:${epoch}`); return { route: 'built-in-mic>speaker' }; };
    return new Proxy(module, { get: (target, key) => (key === 'startAcknowledgingRestarts' && !native.withAcknowledgment) || (key === 'resumeAfterInterruption' && !native.withResume) ? undefined : target[key as string] });
  },
}));

import { nativeVoiceAudio } from './VimicateVoiceModule';

describe('native voice bridge start', () => {
  beforeEach(() => { native.calls = []; });

  it('opts in and starts as one native call, so a hang-up sent meanwhile comes after the start', async () => {
    native.withAcknowledgment = true;
    const started = nativeVoiceAudio.start(3);
    const stopped = nativeVoiceAudio.stop();
    await Promise.all([started, stopped]);
    expect(native.calls).toEqual(['start+ack:3', 'stop']);
  });

  it('falls back to the plain start on a binary without restart acknowledgment', async () => {
    native.withAcknowledgment = false;
    await nativeVoiceAudio.start(4);
    expect(native.calls).toEqual(['start:4']);
  });
});

describe('native voice bridge interruptions', () => {
  beforeEach(() => { native.calls = []; native.listeners.clear(); vi.resetModules(); });
  afterEach(() => { native.withResume = false; });
  const load = async () => (await import('./VimicateVoiceModule')).nativeVoiceAudio;

  it('offers the interruption resume only on a binary that has it, which is the hold capability', async () => {
    native.withResume = false;
    expect((await load()).resumeAfterInterruption).toBeUndefined();
    vi.resetModules();
    native.withResume = true;
    const audio = await load();
    await expect(audio.resumeAfterInterruption?.(7)).resolves.toEqual({ resumed: true, route: 'built-in-mic>speaker' });
    // An ignored resume (superseded, unadvised or after a stop) is reported as such, never as resumed.
    await expect(audio.resumeAfterInterruption?.(0)).resolves.toEqual({ resumed: false });
    expect(native.calls).toEqual(['resume:7', 'resume:0']);
  });

  it('hears interruptions alone, with the system advice to resume when the binary sends it', async () => {
    const audio = await load();
    const heard: unknown[] = [];
    const stop = audio.subscribeInterruptions!(event => heard.push(event));
    expect([...native.listeners.keys()]).toEqual(['onInterruption']);
    native.listeners.get('onInterruption')!({ phase: 'began', id: 4 });
    native.listeners.get('onInterruption')!({ phase: 'ended', shouldResume: true, id: 4 });
    native.listeners.get('onInterruption')!({ phase: 'ended', id: 'x' });
    expect(heard).toEqual([{ type: 'interruption', phase: 'began', id: 4 }, { type: 'interruption', phase: 'ended', shouldResume: true, id: 4 }, { type: 'interruption', phase: 'ended' }]);
    stop();
    expect(native.listeners.size).toBe(0);
  });

  it('hears every notice but frames on the control subscription, and frames as well on the full one', async () => {
    const audio = await load();
    const heard: unknown[] = [];
    const stop = audio.subscribeControl!(event => heard.push(event));
    expect([...native.listeners.keys()].sort()).toEqual(['onEngine', 'onInterruption', 'onPlayback', 'onPlaybackOverflow', 'onRouteChange']);
    native.listeners.get('onEngine')!({ type: 'restarted', restartId: 3 });
    native.listeners.get('onPlayback')!({ epoch: 1, generation: 2, sequence: 1 });
    expect(heard).toEqual([{ type: 'engine', kind: 'restarted', restartId: 3 }, { type: 'played', epoch: 1, generation: 2, sequence: 1 }]);
    stop();
    expect(native.listeners.size).toBe(0);
    const all = audio.subscribe(() => undefined);
    expect([...native.listeners.keys()]).toContain('onAudioFrame');
    expect(native.listeners.size).toBe(6);
    all();
    expect(native.listeners.size).toBe(0);
  });
});
