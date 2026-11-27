import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { launchGuardedBackgroundTask } from '../async/guardedBackgroundTask';
import { saveValue } from '../storage/workspaceStore';
import { applyStarOverrides, updatedStarOverrides, type StarOverrides } from '../workspace/workspacePresentation';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { STARRED_SESSION_KEYS } from './gatewayWorkspaceStorageKeys';

/** Star toggling: the workspace's star overrides stay the one authority for starred state. */
export function useGatewayStarToggle(projects: WorkspaceProject[], starOverrides: MutableRefObject<StarOverrides>, setProjects: Dispatch<SetStateAction<WorkspaceProject[]>>) {
  return useCallback((sessionKey: string) => {
    const selected = projects.find((project) => project.sessionKey === sessionKey);
    if (!selected) return;
    const next = updatedStarOverrides(starOverrides.current, selected);
    starOverrides.current = next;
    setProjects((current) => applyStarOverrides(current, next));
    launchGuardedBackgroundTask(() => saveValue(STARRED_SESSION_KEYS, JSON.stringify(next)));
  }, [projects, setProjects, starOverrides]);
}
