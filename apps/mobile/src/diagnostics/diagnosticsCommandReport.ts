import { latestFatalDiagnostic, recentViewportDiagnostics } from '../../modules/vimicate-diagnostics';
import type { WorkspaceMessage } from '../workspace/workspaceTypes';
import { latestFatalDiagnosticText, sgtTimestamp } from './latestFatalDiagnostic';
import { transcriptRowDiagnosticsText } from './transcriptRowDiagnostics';
import { runtimeEventLines, runtimeEventText } from './runtimeEventLedger';
import { resetStalls, stallSnapshot, stallText } from './stallRecorder';
import { historyReadSnapshot, historyReadText, resetHistoryReads } from './historyReadLedger';
import { voiceUplinkSnapshot, voiceUplinkText } from './voiceUplinkLedger';

/** `:diagnostics` output. Running identity loads on demand to keep native Expo modules out of import graphs.
 * The history read window is a capture, not a reset. */
export async function diagnosticsCommandReport(messages: readonly WorkspaceMessage[], sessionKey: string) {
  const fatal = latestFatalDiagnostic(); const viewport = recentViewportDiagnostics();
  const running = (await import('./runningDiagnosticIdentity')).runningDiagnosticIdentity();
  const events = runtimeEventText(await runtimeEventLines());
  return `${latestFatalDiagnosticText(fatal, viewport, running)}\n${events}\n${transcriptRowDiagnosticsText(messages, sessionKey)}\n${historyReadText(historyReadSnapshot())}`;
}

/** The report sent to the thread's agent, so nobody has to copy it out of the app. */
export const diagnosticsReportPrompt = (report: string) => `Vimicate :diagnostics report, sent automatically:\n\n${report}`;
/**
 * What bare `:diagnostics` shares with the agent: whether a JS fatal was recorded, when, and on
 * which build. Nothing derived from the message or stack is shared, since message text can take
 * any shape; the full record stays in the local report.
 */
export async function diagnosticsSharedReport() {
  const running = (await import('./runningDiagnosticIdentity')).runningDiagnosticIdentity();
  return sharedFatalRecord(latestFatalDiagnostic(), running);
}

export function sharedFatalRecord(retained: string | null | undefined, running: { build?: string; updateId?: string }) {
  const scope = `running build ${running.build || 'unknown'}, update ${running.updateId || 'unknown'}; JS fatals only, native crashes are not captured`;
  if (!retained?.trim()) return `no retained fatal breadcrumb\n${scope}`;
  const head = retained.split('\n', 1)[0] ?? '';
  const at = Number(/^at=(\d{10,13}) /u.exec(head)?.[1]);
  const build = /^at=\d+ build=([\w.]+\(\w+\)) /u.exec(head)?.[1] ?? 'unknown';
  return `retained JS fatal at ${Number.isFinite(at) ? sgtTimestamp(at) : 'unknown time'}, build ${build}; details stay on the device\n${scope}`;
}

/** Variants whose whole output is counts, timings and fixed labels, so all of it may be shared. */
const SHAREABLE_VARIANTS = new Set(['reset-reads', 'lag', 'lag reset', 'voice']);

/**
 * Connected, a parsed `:diagnostics` becomes an ordinary prompt, so nobody copies a report out of
 * the app. Bare, it carries the shareable crash record, read under the submission's own scene
 * authority (`owned`); if the connection changes meanwhile, the command stays a command and shows
 * its local report. A counts-only variant carries its whole output. A sent report never resets
 * a window, so no count can fall between windows or be lost to a refused send; the resetting
 * variants reset only when run locally (offline). The submission keeps either report off a
 * connection other than the one it was built on.
 */
export function diagnosticsPromptFor(body: string, parsed: { typedCommand: string; commandArguments: string }, revision: () => number, owned: (report: Promise<string>) => Promise<string>) {
  // Synchronous null for everything else, so ordinary prompts keep their exact timing.
  if (parsed.typedCommand !== ':diagnostics' || parsed.commandArguments && !SHAREABLE_VARIANTS.has(parsed.commandArguments)) return null;
  if (parsed.commandArguments) return owned(Promise.resolve(diagnosticsReportPrompt(diagnosticsVariantCapture(parsed.commandArguments))));
  const before = revision();
  return owned(diagnosticsSharedReport()).then(shared => revision() === before ? diagnosticsReportPrompt(shared) : body);
}

/** `:diagnostics` captures, and `:diagnostics reset-reads` prints the closed
 * history read window's final counts, then starts a new window. `:diagnostics lag`
 * prints the recorded stalls, and `:diagnostics lag reset` also starts a new window.
 * `:diagnostics voice` prints the Live Voice microphone uplink of recent calls. */
export async function diagnosticsCommandOutput(commandArguments: string, messages: readonly WorkspaceMessage[], sessionKey: string) {
  if (SHAREABLE_VARIANTS.has(commandArguments)) return diagnosticsVariantOutput(commandArguments);
  if (commandArguments) throw new Error(':diagnostics takes no arguments except reset-reads, lag, lag reset and voice.');
  return diagnosticsCommandReport(messages, sessionKey);
}

/** A counts-only variant's output as a sent report. A sent report reads its window without resetting it. */
function diagnosticsVariantCapture(commandArguments: string) {
  if (commandArguments === 'reset-reads') return `:diagnostics reset-reads, sent, so this history read window was not reset\n${historyReadText(historyReadSnapshot())}`;
  if (commandArguments === 'lag reset') return `:diagnostics lag reset, sent, so this lag window was not reset\n${stallText(stallSnapshot())}`;
  return diagnosticsVariantOutput(commandArguments);
}

/** A counts-only variant's local output. `reset-reads` and `lag reset` close their window as they run. */
function diagnosticsVariantOutput(commandArguments: string) {
  if (commandArguments === 'reset-reads') return `:diagnostics reset-reads closed this history read window and started a new one\n${historyReadText(resetHistoryReads())}`;
  if (commandArguments === 'lag') return `:diagnostics lag\n${stallText(stallSnapshot())}`;
  if (commandArguments === 'voice') return `:diagnostics voice\n${voiceUplinkText(voiceUplinkSnapshot())}`;
  return `:diagnostics lag reset closed this lag window and started a new one\n${stallText(resetStalls())}`;
}

/** A :diagnostics report is never sent on a connection other than the one it was built on. */
export const diagnosticsConnectionChanged = 'The Gateway connection changed while the :diagnostics report was prepared, so it was not sent. Check the thread and run it again.';

/** `false` sent nothing. `holds` and `assertHolds` recheck the connection at dispatch and for a queued fallback. */
export type PreparedDiagnostics = { body: string; holds: () => boolean; assertHolds: () => void } | false;

/**
 * Turns a parsed `:diagnostics` into the prompt it sends, fenced to the connection it was built on.
 * Synchronous null for anything else, so ordinary prompts keep their exact timing. A scene retiring
 * while the report is read, or a connection change (reported through `notice`), sends nothing and
 * publishes no row.
 */
export function prepareDiagnostics(body: string, parsed: { typedCommand: string; commandArguments: string }, client: { readonly connectionRevision: number },
  owned: (report: Promise<string>) => Promise<string>, ownsScene: () => boolean, notice: (detail: string) => void): Promise<PreparedDiagnostics> | null {
  const prompt = diagnosticsPromptFor(body, parsed, () => client.connectionRevision, owned);
  if (!prompt) return null;
  const revision = client.connectionRevision;
  // Rechecked right after the caller's await too: the scene must still own the send and the socket be the same.
  const holds = () => client.connectionRevision === revision && ownsScene();
  const assertHolds = () => { if (!holds()) throw new Error(diagnosticsConnectionChanged); };
  return prompt.then(sent => {
    if (holds()) return { body: sent, holds, assertHolds };
    if (ownsScene()) notice(diagnosticsConnectionChanged);
    return false;
  }, () => false);
}
