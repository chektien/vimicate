import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import type { Dispatch, SetStateAction } from 'react';
import { loadSharedNarration, sameSharedNarrationIdentity, type SharedNarrationState, type SharedNarrationTransport } from './sharedNarration';

type HydrationFlight = {
  controller: AbortController;
  result: Promise<WorkspaceMessage[] | null>;
  started: boolean;
  /** Rows shown to a live refresh. Undefined once any caller needs every record. */
  shown: WorkspaceMessage[] | undefined;
  trailingShown?: WorkspaceMessage[] | undefined;
  trailing?: Promise<WorkspaceMessage[] | null>;
};

/** A live refresh may reuse the records it already holds for this long after a complete read. */
const FULL_READ_MAX_AGE_MS = 5 * 60_000;

/** One generation-scoped flight, one trailing read and one validated supplement. Retiring
 * stops pagination/retries after an outstanding RPC, without cancelling a
 * different caller's publication authority or accepting partial snapshots. */
export class SharedNarrationHydration {
  private state: SharedNarrationState | null = null;
  private cached: WorkspaceMessage[] = [];
  private fullReadAt = -Infinity;
  private flight: HydrationFlight | null = null;
  private warning: { detail: string } | null = null;

  configure(state: SharedNarrationState | null) {
    if (sameSharedNarrationIdentity(this.state, state)) return;
    this.retire();
    this.state = state;
    this.cached = [];
    this.fullReadAt = -Infinity;
  }

  /** A pause can miss live revisions, so the next read is complete. */
  retire() {
    this.flight?.controller.abort();
    this.flight = null;
    this.fullReadAt = -Infinity;
  }

  cache(state: SharedNarrationState | null) {
    return sameSharedNarrationIdentity(this.state, state) ? this.cached : [];
  }

  /** `shown` marks a live refresh, which may reuse held records. History loads and recovery pass none and read every record. */
  async hydrate(transport: SharedNarrationTransport, state: SharedNarrationState, isCurrent: () => boolean, onDetail: Dispatch<SetStateAction<string>>,
    shown?: WorkspaceMessage[]) {
    const owns = () => isCurrent() && sameSharedNarrationIdentity(this.state, state);
    try {
      const messages = await this.load(transport, state, shown);
      if (!messages || !owns()) return null;
      const warning = this.warning;
      if (warning) onDetail(current => owns() && this.warning === warning && current === warning.detail ? '' : current);
      return messages;
    } catch (error) {
      if (!owns()) return null;
      const warning = { detail: error instanceof Error ? `shared narration unavailable: ${error.message}` : 'shared narration unavailable' };
      this.warning = warning;
      onDetail(current => owns() && this.warning === warning ? warning.detail : current);
      return this.cache(state);
    }
  }

  private load(transport: SharedNarrationTransport, state: SharedNarrationState, shown: WorkspaceMessage[] | undefined): Promise<WorkspaceMessage[] | null> {
    if (!sameSharedNarrationIdentity(this.state, state)) return Promise.resolve(null);
    const active = this.flight;
    if (active) {
      if (!active.started) { if (!shown) active.shown = undefined; return active.result; }
      // A caller arriving after snapshot admission needs a newer read. All
      // callers during this flight share one trailing read, even if it fails.
      active.trailingShown = active.trailing && !active.trailingShown ? undefined : shown;
      return active.trailing ??= active.result.catch(() => null).then(() => {
        if (active.controller.signal.aborted) return null;
        this.flight = null;
        return this.load(transport, state, active.trailingShown);
      });
    }
    const controller = new AbortController();
    const flight: HydrationFlight = { controller, started: false, shown, result: Promise.resolve(null) };
    let startedAt = 0; let reusing = false;
    // Batch same-turn callers before admitting the snapshot, not after it.
    const result = Promise.resolve().then(() => {
      flight.started = true;
      startedAt = Date.now();
      const held = flight.shown && startedAt - this.fullReadAt <= FULL_READ_MAX_AGE_MS ? { known: this.cached, shown: flight.shown } : undefined;
      reusing = Boolean(held);
      return loadSharedNarration(transport, state, controller.signal, held);
    }).then(messages => {
      if (controller.signal.aborted || !sameSharedNarrationIdentity(this.state, state)) return null;
      this.cached = messages;
      if (!reusing) this.fullReadAt = startedAt;
      return messages;
    }).catch(error => {
      if (controller.signal.aborted) return null;
      throw error;
    }).finally(() => {
      // Keep the active controller owned until its queued successor starts,
      // so retirement also cancels that promise-continuation interval.
      if (this.flight === flight && !flight.trailing) this.flight = null;
    });
    flight.result = result;
    this.flight = flight;
    return result;
  }
}
