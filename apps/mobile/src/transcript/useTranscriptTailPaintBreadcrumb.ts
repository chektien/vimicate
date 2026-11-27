import { useInsertionEffect, useLayoutEffect, useMemo } from 'react';
import { AppState, Keyboard } from 'react-native';
import { recordViewportDiagnostic } from '../../modules/vimicate-diagnostics';
import { recordRuntimeEvent } from '../diagnostics/runtimeEventLedger';
import type { TranscriptRenderRow } from './transcriptRenderRows';
import { createTranscriptTailPaintBreadcrumb, type TailPaintList } from './transcriptTailPaintBreadcrumb';
import { transcriptViewportRecorder } from './transcriptViewportRecorder';

/** Both existing `:diagnostics` channels: this launch's viewport ring and the persisted runtime ledger. */
function recordTailPaint(line: string) {
  recordViewportDiagnostic(`tail-paint ${line}`);
  recordRuntimeEvent('tail-paint', line);
}

/**
 * TEMPORARY BUG-328 breadcrumb composition. Remove with
 * `transcriptTailPaintBreadcrumb.ts` once BUG-328 is resolved.
 * Observes committed rows, FlashList's settled layout callback and the
 * viewport's diagnostics stream. It never schedules React work or scrolls.
 */
export function useTranscriptTailPaintBreadcrumb(datasetKey: string, rows: readonly TranscriptRenderRow[], fontScale: number, hasNewerHistory: boolean) {
  const breadcrumb = useMemo(() => createTranscriptTailPaintBreadcrumb(recordTailPaint), []);
  // Insertion effects run in declaration order and before child layout
  // effects. The lifetime opens first, then the dataset, then the committed
  // rows, so the first commit's rows are observed and FlashList's commit
  // callback in the same commit reads the rows it is laying out.
  useInsertionEffect(() => breadcrumb.activate(), [breadcrumb]);
  useInsertionEffect(() => { breadcrumb.reset(datasetKey); }, [breadcrumb, datasetKey]);
  useInsertionEffect(() => { breadcrumb.sourceCommit(rows, { fontScale, hasNewerHistory }); });
  useLayoutEffect(() => {
    const subscriptions: { remove(): void }[] = [];
    const subscribe = (create: () => { remove(): void }) => {
      // Diagnostics must never block the transcript, including in hosts without these modules.
      try { subscriptions.push(create()); } catch { /* unavailable */ }
    };
    subscribe(() => AppState.addEventListener('change', (state) => breadcrumb.transition(state)));
    subscribe(() => AppState.addEventListener('memoryWarning', () => breadcrumb.transition('memory')));
    subscribe(() => Keyboard.addListener('keyboardWillShow', () => breadcrumb.transition('kb-show')));
    subscribe(() => Keyboard.addListener('keyboardWillHide', () => breadcrumb.transition('kb-hide')));
    return () => {
      for (const subscription of subscriptions.splice(0)) try { subscription.remove(); } catch { /* already removed */ }
    };
  }, [breadcrumb]);
  return useMemo(() => ({
    diagnosticsFor: (key: string) => transcriptViewportRecorder(key, breadcrumb.observeViewport),
    layoutCommit: (list: TailPaintList | null) => breadcrumb.layoutCommit(list),
  }), [breadcrumb]);
}
