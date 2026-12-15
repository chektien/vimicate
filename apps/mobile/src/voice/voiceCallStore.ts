import { INITIAL_VOICE_CALL, type VoiceCallState } from './voiceCallState';

/**
 * The Live Voice call's observable state and microphone level, for the UI's external-store subscriptions.
 * The call owner alone writes them. A patch that changes nothing notifies nobody, so repeated relay facts do
 * not re-render subscribers, and the level is quantized so the meter re-renders on visible changes only.
 */
export class VoiceCallStore {
  private current: VoiceCallState = INITIAL_VOICE_CALL;
  private level = 0;
  private readonly listeners = new Set<() => void>();
  private readonly levelListeners = new Set<() => void>();

  get state() { return this.current; }
  getSnapshot = () => this.current;
  getLevel = () => this.level;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  subscribeLevel = (listener: () => void) => { this.levelListeners.add(listener); return () => { this.levelListeners.delete(listener); }; };

  publish(patch: Partial<VoiceCallState>) {
    if ((Object.keys(patch) as (keyof VoiceCallState)[]).every(key => Object.is(this.current[key], patch[key]))) return;
    this.current = { ...this.current, ...patch };
    this.listeners.forEach(listener => listener());
  }

  setLevel(rms: number) {
    const level = Math.round(Math.min(1, rms * 4) * 10) / 10;
    if (level === this.level) return;
    this.level = level;
    this.levelListeners.forEach(listener => listener());
  }
}
