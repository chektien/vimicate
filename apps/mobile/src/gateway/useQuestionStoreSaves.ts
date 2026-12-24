import { useEffect, useRef } from 'react';
import type { AsyncQuestionOwner } from '../questions/asyncQuestionOwner';
import { PacedWrites, registerPacedWriter } from '../storage/pacedWrites';
import { saveValue } from '../storage/workspaceStore';

const DRAFT_INTERVAL_MS = 2_000;
type Saves = {
  /** An edited draft. Spaced out, and written when the app leaves. */
  later: (scope: string, owner: AsyncQuestionOwner) => void;
  /** Anything a relaunch acts on: an answer's delivery state, a skip or a discard. */
  now: (scope: string, owner: AsyncQuestionOwner) => void;
  /** Settles once the store as it is now is on disk, or rejects. An answer is sent only after it. */
  admitted: (scope: string, owner: AsyncQuestionOwner) => Promise<void>;
  cleared: (scope: string) => void;
  flush: () => void;
};

/** Every save carries the whole question store, near 200 kB when it is full,
 * and typing an answer or moving inside a card changes it each time. All saves
 * go through here, so the last payload it remembers is the one on disk. */
export function useQuestionStoreSaves(onFailure: (owner: AsyncQuestionOwner) => void) {
  const failed = useRef(onFailure); failed.current = onFailure;
  const saves = useRef<Saves | null>(null);
  if (!saves.current) {
    let last: { scope: string; payload: string; done: Promise<void> } | null = null;
    const store = (scope: string, payload: string) => {
      if (last?.scope === scope && last.payload === payload) return last.done;
      const write = { scope, payload, done: saveValue(scope, payload) };
      last = write; write.done.catch(() => { if (last === write) last = null; });
      return write.done;
    };
    const writes = new PacedWrites<AsyncQuestionOwner>((scope, owner) => { void store(scope, owner.serialize()).catch(() => failed.current(owner)); }, DRAFT_INTERVAL_MS);
    saves.current = {
      later: (scope, owner) => writes.later(scope, owner),
      now: (scope, owner) => { writes.later(scope, owner); writes.flush(); },
      admitted: (scope, owner) => store(scope, owner.serialize()),
      cleared: scope => { void store(scope, '[]').catch(() => undefined); },
      flush: () => writes.flush(),
    };
  }
  useEffect(() => { const owner = saves.current!; const release = registerPacedWriter(owner); return () => { release(); owner.flush(); }; }, []);
  return saves.current;
}
