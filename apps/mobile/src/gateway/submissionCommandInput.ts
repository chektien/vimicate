import { colonCommandInput } from '../prompt/colonCommandInput';
import { modelCommandIntent } from './modelCommandProjection';
import { archivedThreadSendNotice } from './promptDeliveryNotice';

const LOCAL_COMMANDS = new Set([':new', ':status', ':commands', ':context', ':diagnostics', ':healthcheck', ':approvals', ':approve', ':deny', ':reload-projects', ':reconnect', ':repair', ':stop', ':new-thread', ':close-thread', ':remove-project']);

/** Keeps explicit replacement commands distinct from local queued interruption. */
export function submissionCommandInput(body: string, isDelivery: boolean) {
  const commandText = colonCommandInput(body);
  const [commandToken = '', ...argumentParts] = commandText?.split(/\s+/) ?? [];
  const typedCommand = commandToken.toLocaleLowerCase();
  const interrupt = !isDelivery && typedCommand === ':interrupt';
  const commandArguments = interrupt ? commandText!.slice(commandToken.length).trimStart() : argumentParts.join(' ');
  const modelIntent = modelCommandIntent(typedCommand, commandArguments);
  return { commandText, commandToken, typedCommand, interrupt, commandArguments, modelIntent,
    locallyHandled: LOCAL_COMMANDS.has(typedCommand) || Boolean(modelIntent) };
}

/** A colon command needs a selected thread. Say so instead of closing silently. */
export function noThreadNotice(body: string, isDelivery: boolean, sessionKey: string) {
  const { typedCommand } = submissionCommandInput(body, isDelivery);
  return !sessionKey.trim() && typedCommand ? `Select a thread before running ${typedCommand}` : '';
}

/** OpenClaw refuses input to an archived session, so say why instead of sending.
 * Local commands such as :close-thread still run. */
export function archivedTargetNotice(body: string, isDelivery: boolean, sessionKey: string, archive: { isArchived(sessionKey: string): boolean }) {
  return !submissionCommandInput(body, isDelivery).locallyHandled && archive.isArchived(sessionKey.trim()) ? archivedThreadSendNotice : '';
}
