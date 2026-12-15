import { NativeModule, requireOptionalNativeModule } from 'expo';

export type MicrophonePermission = 'granted' | 'denied' | 'undetermined';

/** Native audio events after shape checks. Malformed events are dropped. */
export type VoiceAudioEvent =
  | { type: 'frame'; audioBase64: string; timestampMs: number; rms: number }
  | { type: 'played'; epoch: number; generation: number; sequence: number }
  | { type: 'playback-overflow'; epoch: number; generation: number }
  | { type: 'route'; route: string; reason: string }
  | VoiceInterruptionEvent
  | { type: 'engine'; kind: 'restarted'; restartId?: number }
  | { type: 'engine'; kind: 'failed'; message: string };

/**
 * Another app took the audio session, or gave it back. `shouldResume` is the system's advice on `ended`, and
 * `id` names the interruption (its begin and end share it) so a resume can name the one it ends. Both are absent on older binaries.
 */
/** What a resume did: `resumed: false` when the engine ignored it (superseded, not advised, or stopped since) and touched nothing. */
export type VoiceResumeResult = { resumed: true; route: string } | { resumed: false };

export type VoiceInterruptionEvent = { type: 'interruption'; phase: 'began' | 'ended'; shouldResume?: boolean; id?: number };
export type VoiceControlEvent = Exclude<VoiceAudioEvent, { type: 'frame' }>;

/**
 * The Live Voice audio leaf the voice owner drives. Tests supply a fake. Each
 * call has its own `epoch`: playback and its completions are tagged with it,
 * so a reused engine never mixes one call's audio with the next.
 */
export interface VoiceAudio {
  readonly available: boolean;
  permission(): Promise<MicrophonePermission>;
  requestPermission(): Promise<MicrophonePermission>;
  start(epoch: number): Promise<{ route: string }>;
  enqueuePlayback(audioBase64: string, epoch: number, generation: number, sequence: number): void;
  flushPlayback(epoch: number, generation: number): void;
  /** Reopens native playback after rebuild `restartId`, once JavaScript has retired its own queue. A no-op on binaries without it. */
  acknowledgeRestart?(epoch: number, restartId: number): void;
  stop(): Promise<void>;
  /**
   * Rebuilds the engine and reactivates the session once interruption `id` ended, without deactivating it first.
   * A superseded id (a newer interruption began) is a no-op. Present only on binaries that hold a call through
   * an interruption: its presence is that capability.
   */
  resumeAfterInterruption?(id: number): Promise<VoiceResumeResult>;
  subscribe(listener: (event: VoiceAudioEvent) => void): () => void;
  /** Interruption notices alone, without the frame stream. */
  subscribeInterruptions?(listener: (event: VoiceInterruptionEvent) => void): () => void;
  /** Every notice but frames (playback, rebuilds, interruptions, routes), so an engine owner hears them without a second frame stream. */
  subscribeControl?(listener: (event: VoiceControlEvent) => void): () => void;
}

type Events = {
  onAudioFrame(event: { audioBase64?: unknown; timestampMs?: unknown; rms?: unknown }): void;
  onPlayback(event: { epoch?: unknown; generation?: unknown; sequence?: unknown }): void;
  onPlaybackOverflow(event: { epoch?: unknown; generation?: unknown }): void;
  onRouteChange(event: { route?: unknown; reason?: unknown }): void;
  onInterruption(event: { phase?: unknown; shouldResume?: unknown; id?: unknown }): void;
  onEngine(event: { type?: unknown; message?: unknown; restartId?: unknown }): void;
};

declare class VimicateVoiceNativeModule extends NativeModule<Events> {
  microphonePermission(): Promise<string>;
  requestMicrophonePermission(): Promise<string>;
  start(epoch: number): Promise<{ route?: unknown }>;
  enqueuePlayback(audioBase64: string, epoch: number, generation: number, sequence: number): Promise<void>;
  flushPlayback(epoch: number, generation: number): Promise<void>;
  // Absent on binaries built before restart acknowledgment.
  startAcknowledgingRestarts?(epoch: number): Promise<{ route?: unknown }>;
  // Absent on binaries built before interruption holds.
  resumeAfterInterruption?(id: number): Promise<{ resumed?: unknown; route?: unknown }>;
  acknowledgeRestart?(epoch: number, restartId: number): Promise<void>;
  stop(): Promise<void>;
}

// Optional: a JavaScript update can reach a binary built before this module.
const nativeModule = requireOptionalNativeModule<VimicateVoiceNativeModule>('VimicateVoice');

const permission = (value: unknown): MicrophonePermission => value === 'granted' || value === 'denied' ? value : 'undetermined';
const text = (value: unknown, fallback: string) => typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : fallback;
const unavailable = () => new Error('Live Voice needs a newer Vimicate build.');
const ignore = () => undefined;
const interruption = (event: { phase?: unknown; shouldResume?: unknown; id?: unknown }): VoiceInterruptionEvent => ({
  type: 'interruption', phase: event.phase === 'ended' ? 'ended' : 'began',
  ...(event.phase === 'ended' && typeof event.shouldResume === 'boolean' ? { shouldResume: event.shouldResume } : {}),
  ...(Number.isSafeInteger(event.id) ? { id: event.id as number } : {}),
});
const resumesInterruptions = typeof nativeModule?.resumeAfterInterruption === 'function';

export const nativeVoiceAudio: VoiceAudio = {
  available: nativeModule !== null,
  async permission() { return nativeModule ? permission(await nativeModule.microphonePermission()) : 'undetermined'; },
  async requestPermission() {
    if (!nativeModule) throw unavailable();
    return permission(await nativeModule.requestMicrophonePermission());
  },
  async start(epoch) {
    if (!nativeModule) throw unavailable();
    // Opting in and starting are one native operation, so a stop sent meanwhile cannot be overtaken by the start.
    const started = typeof nativeModule.startAcknowledgingRestarts === 'function' ? nativeModule.startAcknowledgingRestarts(epoch) : nativeModule.start(epoch);
    return { route: text((await started)?.route, 'unknown') };
  },
  enqueuePlayback(audioBase64, epoch, generation, sequence) { void nativeModule?.enqueuePlayback(audioBase64, epoch, generation, sequence).catch(ignore); },
  flushPlayback(epoch, generation) { void nativeModule?.flushPlayback(epoch, generation).catch(ignore); },
  acknowledgeRestart(epoch, restartId) { void nativeModule?.acknowledgeRestart?.(epoch, restartId).catch(ignore); },
  async stop() { await nativeModule?.stop(); },
  ...(resumesInterruptions ? {
    async resumeAfterInterruption(id: number): Promise<VoiceResumeResult> {
      const result = await nativeModule!.resumeAfterInterruption!(id);
      // Only an explicit resume counts; anything else is an ignored one.
      return result?.resumed === true ? { resumed: true, route: text(result.route, 'unknown') } : { resumed: false };
    },
  } : {}),
  subscribeInterruptions(listener) {
    if (!nativeModule) return ignore;
    const subscription = nativeModule.addListener('onInterruption', event => listener(interruption(event)));
    return () => subscription.remove();
  },
  subscribe(listener) {
    if (!nativeModule) return ignore;
    const frames = nativeModule.addListener('onAudioFrame', event => {
      if (typeof event.audioBase64 === 'string' && Number.isSafeInteger(event.timestampMs) && typeof event.rms === 'number' && Number.isFinite(event.rms)) {
        listener({ type: 'frame', audioBase64: event.audioBase64, timestampMs: event.timestampMs as number, rms: Math.min(1, Math.max(0, event.rms)) });
      }
    });
    const control = controlSubscription(listener);
    return () => { frames.remove(); control(); };
  },
  subscribeControl(listener) { return controlSubscription(listener); },
};

/** Every notice but frames, each after its shape check. */
function controlSubscription(listener: (event: VoiceControlEvent) => void) {
  const module = nativeModule;
  if (!module) return ignore;
  const subscriptions = [
    module.addListener('onPlayback', event => {
      if (Number.isSafeInteger(event.epoch) && Number.isSafeInteger(event.generation) && Number.isSafeInteger(event.sequence)) {
        listener({ type: 'played', epoch: event.epoch as number, generation: event.generation as number, sequence: event.sequence as number });
      }
    }),
    module.addListener('onPlaybackOverflow', event => {
      if (Number.isSafeInteger(event.epoch) && Number.isSafeInteger(event.generation)) {
        listener({ type: 'playback-overflow', epoch: event.epoch as number, generation: event.generation as number });
      }
    }),
    module.addListener('onRouteChange', event => listener({ type: 'route', route: text(event.route, 'unknown'), reason: text(event.reason, 'other') })),
    module.addListener('onInterruption', event => listener(interruption(event))),
    module.addListener('onEngine', event => listener(event.type === 'restarted'
      ? { type: 'engine', kind: 'restarted', ...(Number.isSafeInteger(event.restartId) ? { restartId: event.restartId as number } : {}) }
      : { type: 'engine', kind: 'failed', message: text(event.message, 'Audio stopped.') })),
  ];
  return () => subscriptions.forEach(subscription => subscription.remove());
}
