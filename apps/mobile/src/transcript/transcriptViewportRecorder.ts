import { recordViewportDiagnostic } from '../../modules/vimicate-diagnostics';
import { createTranscriptViewportDiagnostics, type TranscriptViewportDiagnosticObserver } from './transcriptViewportDiagnostics';

/** The viewport's recorder on the native diagnostics channel. Composition may add an observer. */
export function transcriptViewportRecorder(datasetKey: string, observe?: TranscriptViewportDiagnosticObserver) {
  return createTranscriptViewportDiagnostics(datasetKey, recordViewportDiagnostic, Date.now, observe);
}
