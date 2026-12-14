import { describe, expect, it } from 'vitest';
import { promptWithProjectContext } from './projectPromptContext';
import { reconcileRegistryPayload } from '../workspace/registryProjection';
import type { WorkspaceProject } from '../workspace/workspaceTypes';

const thread: WorkspaceProject = { id: 'example-thread', sessionKey: 'dashboard:example-thread', name: 'example thread', path: '~/projects/example-notes', branch: '—', starred: false, threadCount: 0, state: 'idle', kind: 'thread', rootSessionKey: 'agent:main:direct:vimicate-ios:project:notes', projectName: 'notes' };

/** Projects one registry entry with one thread, then renders that thread's prompt. */
function threadPrompt(fields: string[]) {
  const markdown = ['# Vimicate Projects', '## Projects', '## Sample', '- id: sample', '- group: work', '- repo: ~/repos/example-app/', ...fields, '- backend: openclaw', '- notes:', '  - Sample notes.', ''].join('\n');
  const threads = { threads: [{ threadID: 'review', label: 'review', parentProjectID: 'sample', state: 'active', order: 1, currentBinding: { backend: 'openclaw', stableSessionKey: 'agent:main:dashboard:review', state: 'current' } }] };
  const projected = reconcileRegistryPayload([], { projects: { markdown }, threads: { json: JSON.stringify(threads) } });
  const row = projected.find((project) => project.kind === 'thread');
  return { row, prompt: promptWithProjectContext('Run the checks', row) };
}
const unchanged = ['Vimicate project context:', '- Project: Sample', '- Workspace root: ~/repos/example-app', '- Thread: review',
  '- Before working, read and follow the nearest AGENTS.md instructions for this workspace.', '', 'User prompt:', 'Run the checks'].join('\n');

describe('project prompt context', () => {
  it('binds a thread prompt to its parent repo and AGENTS instructions', () => {
    expect(promptWithProjectContext('Review chapter 4', thread)).toContain('- Project: notes\n- Workspace root: ~/projects/example-notes\n- Thread: example thread\n- Before working, read and follow the nearest AGENTS.md');
  });
  it('does not wrap the Vimicate root session', () => {
    expect(promptWithProjectContext('hello', { ...thread, id: 'vimicate', rootSessionKey: 'agent:main:direct:vimicate-ios' })).toBe('hello');
  });

  it('names a repo whose roots are all on another machine and says how to reach it', () => {
    const { prompt } = threadPrompt(['- file-roots:', '  - repo@work-mac: ~/repos/example-app/', '  - implementation@work-mac: ~/repos/example-app/packages/core/', '- default-executor: work-mac']);
    expect(prompt).toBe(['Vimicate project context:', '- Project: Sample', '- Workspace root: ~/repos/example-app (on work-mac)',
      '- Machine: this workspace is on work-mac, not the Gateway machine. A missing local path does not mean it is absent. Work with it there (for example over SSH), including the AGENTS.md read below.',
      '- Thread: review', '- Before working, read and follow the nearest AGENTS.md instructions for this workspace.', '', 'User prompt:', 'Run the checks'].join('\n'));
  });

  it('renders exactly as before for a Gateway root, an executor preference, other roots, or no fields', () => {
    for (const fields of [[], ['- file-roots:', '  - repo@gateway: ~/repos/example-app/'], ['- file-roots:', '  - repo@gateway: ~/repos/example-app/', '  - repo@work-mac: ~/repos/example-app/'],
      ['- default-executor: work-mac'], ['- default-executor: studiomac'], ['- file-roots:', '  - research@work-mac: ~/repos/example-docs/']]) {
      const { row, prompt } = threadPrompt(fields);
      expect(row?.workspaceHost).toBeUndefined();
      expect(prompt).toBe(unchanged);
    }
  });

  it('drops a previously projected host once the registry no longer places the root elsewhere', () => {
    const { row } = threadPrompt(['- file-roots:', '  - repo@work-mac: ~/repos/example-app/']);
    expect(row?.workspaceHost).toBe('work-mac');
    const markdown = '## Sample\n- id: sample\n- repo: ~/repos/example-app/\n- file-roots:\n  - repo@gateway: ~/repos/example-app/\n- backend: openclaw\n';
    const reprojected = reconcileRegistryPayload(row ? [{ ...row, kind: 'project', sessionKey: 'agent:main:direct:vimicate-ios:project:sample' }] : [], { projects: { markdown } });
    expect(reprojected[0]?.workspaceHost).toBeUndefined();
  });
});
