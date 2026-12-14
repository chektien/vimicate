import { launchGuardedBackgroundTask } from '../async/guardedBackgroundTask';
import { saveValue } from '../storage/workspaceStore';
import { SELECTED_SESSION_KEY } from './gatewayWorkspaceStorageKeys';
import { serializedPersistedWorkspaceSelection } from './persistedWorkspaceSelection';

/** Saves the selected thread in the background. A failed save keeps the in-memory selection. */
export function persistWorkspaceSelection(sessionKey: string, projectID: string) {
  launchGuardedBackgroundTask(() => saveValue(SELECTED_SESSION_KEY, serializedPersistedWorkspaceSelection(sessionKey, projectID)));
}
