import { colonCommandInput } from '../prompt/colonCommandInput';

export type WorkspacePresentationCommandContext = {
  applyTranscriptCommand: (input: string) => string | null;
  setStatus: (status: string) => void;
  /** Opens update notes and moves keyboard focus onto them; returns the status. */
  openUpdateNotes: () => string;
  openProjectFiles: () => void;
  /** The Projects refresh: reloads the registry and checks for an app update, like the rail's refresh icon. */
  reloadProjects: () => void;
  showShortcuts: () => void;
  applyThreadSortCommand: (argumentsInput: string) => string;
  /** Live Voice's `:voice` commands; true when the input was one. */
  runVoiceCommand?: (input: string) => boolean;
};

/** Local colon commands the shell owns; never sent to the Gateway as text. */
export function runWorkspacePresentationCommand(input: string, context: WorkspacePresentationCommandContext) {
  if (!colonCommandInput(input)) return false;
  const transcriptMessage = context.applyTranscriptCommand(input);
  if (transcriptMessage) { context.setStatus(transcriptMessage); return true; }
  const [rawName = '', ...argumentsList] = input.trim().split(/\s+/);
  const name = rawName.toLocaleLowerCase();
  if (name === ':update-notes') { context.setStatus(argumentsList.length ? 'usage: :update-notes' : context.openUpdateNotes()); return true; }
  if (name === ':reload-projects') { if (argumentsList.length) context.setStatus('usage: :reload-projects'); else context.reloadProjects(); return true; }
  if (name === ':files') { if (argumentsList.length) context.setStatus('usage: :files'); else context.openProjectFiles(); return true; }
  if ([':help', ':h', ':shortcuts'].includes(name)) { if (argumentsList.length) context.setStatus('usage: :help'); else context.showShortcuts(); return true; }
  if (name === ':voice') return context.runVoiceCommand?.(input) ?? false;
  if (name !== ':thread-sort') return false;
  context.setStatus(context.applyThreadSortCommand(argumentsList.join(' ')));
  return true;
}
