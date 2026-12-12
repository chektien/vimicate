import { useMemo } from 'react';
import type { OpenClawClient } from './OpenClawClient';

/** The workspace's project and shared file reads, bound to the current client and stable while it is. */
export function useGatewayProjectFileReads(client: OpenClawClient) {
  return useMemo(() => ({
    listProjectFiles: (projectId: string, path = '') => client.listProjectFiles(projectId, path),
    readProjectFile: (projectId: string, path: string) => client.readProjectFile(projectId, path),
    resolveSharedFile: (sourcePath: string) => client.resolveSharedFile(sourcePath),
    listSharedFiles: (projectId: string, path = '') => client.listSharedFiles(projectId, path),
    readSharedFile: (projectId: string, path: string) => client.readSharedFile(projectId, path),
  }), [client]);
}
