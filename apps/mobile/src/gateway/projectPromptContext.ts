import type { WorkspaceProject } from '../workspace/workspaceTypes';

export function promptWithProjectContext(message: string, project: WorkspaceProject | undefined) {
  if (!project || project.rootSessionKey === 'agent:main:direct:vimicate-ios' || project.id === 'vimicate' || !project.path.trim()) return message;
  const projectName = project.projectName || (project.kind === 'thread' ? 'project' : project.name);
  const host = project.workspaceHost;
  const lines = [
    'Vimicate project context:',
    `- Project: ${projectName}`,
    `- Workspace root: ${project.path.trim()}${host ? ` (on ${host})` : ''}`,
    ...(host ? [`- ${remoteWorkspaceNotice(host)}`] : []),
    ...(project.kind === 'thread' ? [`- Thread: ${project.name}`] : []),
    '- Before working, read and follow the nearest AGENTS.md instructions for this workspace.',
    '',
    'User prompt:',
    message,
  ];
  return lines.join('\n');
}

/** Agent-facing routing for a root the registry places on another machine (`workspaceHost`). */
export function remoteWorkspaceNotice(host: string) {
  return `Machine: this workspace is on ${host}, not the Gateway machine. A missing local path does not mean it is absent. Work with it there (for example over SSH), including the AGENTS.md read below.`;
}
