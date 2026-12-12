/** `talk` is the connection's Live Voice channel: a live call holds the socket. */
type GraceClient = { status: string; connectionRevision: number; talk?: { readonly live: boolean; carriesLiveCall?(ms: number): boolean } };
type Kept = { revision: number; client: GraceClient; disconnect: () => void; held?: () => boolean };

export const SCENE_SOCKET_GRACE_MS = 30_000;

/**
 * iOS reports `inactive` for Control Center, notifications, the app switcher
 * and banners. Publication still suspends at that boundary, but the socket is
 * kept briefly so a transient interruption does not cost a full reconnect and
 * rehydration. `background`, grace expiry or any socket replacement releases it.
 * A socket that `held` says is still needed (a live Live Voice call) is kept
 * through `background` too, with no grace timer, until the hold ends.
 * A held call keeps its claim even when its socket is down, so the call can
 * reconnect while away (`HeldCallReconnect`); the replacement is then the
 * socket kept (`adopt`), resumed on foreground and released when the call ends.
 * The caller still proves liveness and rehydrates dropped state on resume.
 */
export class SceneSocketGrace {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private kept: Kept | null = null;

  suspend(state: string, client: GraceClient, disconnect: () => void, graceMs = SCENE_SOCKET_GRACE_MS, held: () => boolean = () => client.talk?.live === true) {
    this.release();
    if (held()) { this.kept = { revision: client.connectionRevision, client, disconnect, held }; return; }
    if (client.status !== 'connected') { disconnect(); return; }
    if (state !== 'inactive') { disconnect(); return; }
    this.kept = { revision: client.connectionRevision, client, disconnect };
    this.timer = setTimeout(() => this.release(), graceMs);
  }

  /** `background` arrived: a held socket stays, any other kept socket goes. */
  releaseUnlessHeld() { if (!this.kept?.held?.()) this.release(); }

  /** The hold may have ended (the call finished while suspended): a socket no longer held goes now. */
  releaseIfUnheld() { if (this.kept?.held && !this.kept.held()) this.release(); }

  /** Releases a held socket as soon as its call ends while the app is away, then tells `changed`. Returns the unsubscribe. */
  watchCalls(talk: { onLiveChange(listener: () => void): () => void } | undefined, changed: () => void = () => undefined) {
    return talk?.onLiveChange(() => { this.releaseIfUnheld(); changed(); }) ?? (() => undefined);
  }

  /** True while the app is away and a live call holds the connection, connected or not. */
  holdsCall() { return Boolean(this.kept?.held?.()); }

  /** A held call reconnected while away: the replacement is now the socket kept and released. */
  adopt(client: GraceClient) { if (this.kept?.held && this.kept.client === client) this.kept = { ...this.kept, revision: client.connectionRevision }; }

  /** Disconnects a kept socket now, only if it is still the one kept; a replacement socket is never touched. */
  release() {
    const kept = this.kept; this.forget();
    if (kept && kept.client.connectionRevision === kept.revision) kept.disconnect();
  }

  /** True when the same socket is still reported connected; liveness is the caller's check. */
  resume(client: GraceClient) {
    const kept = this.kept; this.forget();
    return Boolean(kept && client.status === 'connected' && client.connectionRevision === kept.revision);
  }

  private forget() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null; this.kept = null;
  }
}

/**
 * What resuming a kept socket does when its health probe fails: give up on a socket that was
 * replaced meanwhile, keep one that still carries a live call's traffic (and catch up), and
 * reconnect otherwise.
 */
export function resumeAfterFailedProbe(client: GraceClient, probedRevision: number): 'stale' | 'keep' | 'reconnect' {
  if (client.connectionRevision !== probedRevision) return 'stale';
  return client.talk?.carriesLiveCall?.(5_000) === true ? 'keep' : 'reconnect';
}
