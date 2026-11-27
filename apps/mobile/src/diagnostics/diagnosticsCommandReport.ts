import { latestFatalDiagnostic, recentViewportDiagnostics } from '../../modules/vimicate-diagnostics';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { latestFatalDiagnosticText } from './latestFatalDiagnostic';
import { transcriptRowDiagnosticsText } from './transcriptRowDiagnostics';
import { runtimeEventLines, runtimeEventText } from './runtimeEventLedger';
import { resetStalls, stallSnapshot, stallText } from './stallRecorder';
import { historyReadSnapshot, historyReadText, resetHistoryReads } from './historyReadLedger';

/** `:diagnostics` output. Running identity loads on demand to keep native Expo modules out of import graphs.
 * The history read window is a capture, not a reset. */
export async function diagnosticsCommandReport(messages: readonly WorkspaceMessage[], sessionKey: string) {
  const fatal = latestFatalDiagnostic(); const viewport = recentViewportDiagnostics();
  const running = (await import('./runningDiagnosticIdentity')).runningDiagnosticIdentity();
  const events = runtimeEventText(await runtimeEventLines());
  return `${latestFatalDiagnosticText(fatal, viewport, running)}\n${events}\n${transcriptRowDiagnosticsText(messages, sessionKey)}\n${historyReadText(historyReadSnapshot())}`;
}

/** `:diagnostics` captures, and `:diagnostics reset-reads` prints the closed
 * history read window's final counts, then starts a new window. `:diagnostics lag`
 * prints the recorded stalls, and `:diagnostics lag reset` also starts a new window. */
export async function diagnosticsCommandOutput(commandArguments: string, messages: readonly WorkspaceMessage[], sessionKey: string) {
  if (commandArguments === 'reset-reads') return `:diagnostics reset-reads closed this history read window and started a new one\n${historyReadText(resetHistoryReads())}`;
  if (commandArguments === 'lag') return `:diagnostics lag\n${stallText(stallSnapshot())}`;
  if (commandArguments === 'lag reset') return `:diagnostics lag reset closed this lag window and started a new one\n${stallText(resetStalls())}`;
  if (commandArguments) throw new Error(':diagnostics takes no arguments except reset-reads, lag and lag reset.');
  return diagnosticsCommandReport(messages, sessionKey);
}
