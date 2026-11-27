import { useLayoutEffect, useRef, useState, type DependencyList } from 'react';
import { AppState, type View } from 'react-native';
import { beginVimicateFileShare, isVimicateStreamedFileShareAvailable, maximumVimicateFileShareBytes,
  shareVimicateFile, type VimicateFileShareAnchor } from '../../modules/vimicate-file-links';
import { PROJECT_FILE_SHARE_MAX_BYTES, type ProjectFileShareTransfer } from '../gateway/projectFileSharing';
import { projectFileShareFailure } from './projectFileShareFailure';

export type OriginalFileShareInput = { signal: AbortSignal; writeChunk?: (offset: number, dataBase64: string) => Promise<void> };
/** `admissible` lets a source veto presentation after its authority retired. */
export type OriginalFileShareTransfer = ProjectFileShareTransfer & { admissible?: () => boolean };
export type OriginalFileShareReader = (input: OriginalFileShareInput) => Promise<OriginalFileShareTransfer>;

/** One explicit original-file share. Transfer custody ends on scope change,
 * unmount, cancel or backgrounding; the native chooser keeps it through handoff. */
export function useOriginalFileShare({ name, size, read, scope, onFocus, maximumBytes }: {
  name: string; size: number; read: OriginalFileShareReader | undefined; scope: DependencyList; onFocus: () => void;
  /** Absolute bound for sources whose originals are always fully transferred. */
  maximumBytes?: number;
}) {
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'sharing'>('idle');
  const [problem, setProblem] = useState('');
  const request = useRef<AbortController | null>(null);
  const chooser = useRef<AbortController | null>(null);
  const button = useRef<View>(null);
  useLayoutEffect(() => {
    setPhase('idle'); setProblem('');
    const subscription = AppState.addEventListener('change', state => {
      // Opening a receiving app may background Vimicate before the activity's
      // completion. Native custody lasts through that handoff, not just foreground.
      if (state !== 'active' && request.current !== chooser.current) { request.current?.abort(); setPhase('idle'); }
    });
    return () => { subscription.remove(); request.current?.abort(); request.current = null; };
  }, scope);
  const share = async () => {
    if (request.current || AppState.currentState !== 'active') return;
    onFocus(); setProblem('');
    const streamed = isVimicateStreamedFileShareAvailable();
    if (maximumBytes !== undefined && size > maximumBytes) { setProblem('Sharing is limited to 32 MiB for this file.'); return; }
    if (!streamed && size > PROJECT_FILE_SHARE_MAX_BYTES) {
      setProblem('Sharing is limited to 32 MiB on this build. Install the next TestFlight build to share this file.'); return;
    }
    if (!streamed && (size > maximumVimicateFileShareBytes() || maximumVimicateFileShareBytes() === 0)) {
      setProblem('Install the next TestFlight build to share this file.'); return;
    }
    if (!read) { setProblem('This Gateway does not support original-file sharing yet.'); return; }
    const current = new AbortController(); request.current = current; setPhase('downloading');
    const expire = () => {
      if (request.current === current && !current.signal.aborted) setProblem('File transfer timed out. Try again.');
      current.abort();
    };
    let timeout = setTimeout(expire, 5 * 60 * 1000);
    let stage: Awaited<ReturnType<typeof beginVimicateFileShare>> | undefined;
    const cancelStage = () => { void stage?.cancel().catch(() => undefined); };
    current.signal.addEventListener('abort', cancelStage, { once: true });
    let presenting = false;
    try {
      if (streamed) stage = await beginVimicateFileShare(name, size);
      if (current.signal.aborted) return;
      const file = await read({ signal: current.signal,
        ...(stage ? { writeChunk: async (offset: number, dataBase64: string) => {
          await stage!.append(offset, dataBase64);
          if (current.signal.aborted || request.current !== current) return;
          clearTimeout(timeout); timeout = setTimeout(expire, 5 * 60 * 1000);
        } } : {}) });
      const anchor = await measureAnchor(button.current);
      if (request.current !== current || current.signal.aborted || AppState.currentState !== 'active') return;
      if (file.admissible?.() === false) throw new Error('Gateway connection was replaced.');
      clearTimeout(timeout); presenting = true; chooser.current = current; setPhase('sharing');
      // The native owner retains the original in its private directory until
      // the chooser finishes. No URI or provider permission escapes this bridge.
      if (stage && file.streamed) await stage.present(anchor);
      else if (!stage && !file.streamed) await shareVimicateFile(file.dataBase64, file.filename, file.mimeType, anchor);
      else throw new Error('Invalid original file transfer response.');
    } catch (error) {
      if (request.current === current && !current.signal.aborted) setProblem(projectFileShareFailure(error, presenting));
    } finally {
      clearTimeout(timeout);
      current.signal.removeEventListener('abort', cancelStage);
      await stage?.cancel().catch(() => undefined);
      if (chooser.current === current) chooser.current = null;
      if (request.current === current) { request.current = null; setPhase('idle'); }
    }
  };
  const cancel = () => { request.current?.abort(); setPhase('idle'); };
  return { phase, problem, button, share, cancel };
}

function measureAnchor(view: View | null): Promise<VimicateFileShareAnchor> {
  return new Promise(resolve => {
    const fallback = { x: 0, y: 0, width: 0, height: 0 };
    if (!view) { resolve(fallback); return; }
    const timeout = setTimeout(() => resolve(fallback), 750);
    view.measureInWindow((x, y, width, height) => { clearTimeout(timeout); resolve({ x, y, width, height }); });
  });
}
