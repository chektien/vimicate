import { describe, expect, it } from 'vitest';
import { createPromptState } from '../prompt/vimPromptCore';
import { createTranscriptBuffer, createTranscriptVimState } from '../transcript/transcriptVim';
import { sessionUsage, startupStatus, workspaceModeLabel } from './statusProjection';
import { projectRailStartupPresentation } from '../workspace/projectRailStartupPresentation';
import type { WorkspaceProject } from '../workspace/workspaceTypes';

describe('workspace status projection', () => {
  it('does not report prompt insert mode while another pane owns focus', () => {
    const prompt = { ...createPromptState(), mode: 'insert' as const };
    const transcript = createTranscriptVimState(createTranscriptBuffer([{ id: 'one', role: 'assistant', text: 'one' }]));
    expect(workspaceModeLabel('prompt', prompt, transcript)).toBe('insert');
    expect(workspaceModeLabel('projects', prompt, transcript)).toBe('normal');
    expect(workspaceModeLabel('transcript', prompt, transcript)).toBe('normal');
    expect(workspaceModeLabel('transcript', { ...prompt, mode: 'normal' }, { ...transcript, visualMode: 'block' })).toBe('visual-block');
  });

  it('keeps the context window visible when the current size is unknown', () => {
    expect(sessionUsage({ totalTokens: 143454, contextTokens: 258400 } as never)).toBe('143k/258k');
    expect(sessionUsage({ contextTokens: 258400 } as never)).toBe('—/258k');
    expect(sessionUsage({ contextTokens: 258400, estimatedCostUsd: 1.234 } as never)).toBe('—/258k · $1.23');
    expect(sessionUsage({ totalTokens: 5000 } as never)).toBe('');
    expect(sessionUsage(undefined)).toBe('');
  });
});

describe('the footer before a conversation is selected', () => {
  const rail = (paired: boolean, registryReady: boolean) => projectRailStartupPresentation([], { paired, registryReady, fixture: false });
  const project = { sessionKey: 'agent:main:direct:demo', path: '~/repos/demo' } as WorkspaceProject;

  it('says pair to load projects only for an unpaired app, which is idle', () => {
    expect(startupStatus(undefined, rail(false, false), 'idle')).toBe('pair to load projects');
  });

  it('says projects are loading only while a paired app is connected', () => {
    expect(startupStatus(undefined, rail(true, false), 'connected')).toBe('loading projects…');
    expect(startupStatus(undefined, rail(true, false), 'connecting')).toBe('connecting…');
  });

  it('says the Gateway cannot be reached on an offline paired start instead of loading', () => {
    expect(startupStatus(undefined, rail(true, false), 'error')).toBe("can't reach Gateway");
    expect(startupStatus(undefined, rail(true, false), 'disconnected')).toBe("can't reach Gateway");
    expect(startupStatus(undefined, rail(true, false), 'idle')).toBe('Gateway disconnected');
  });

  it('keeps the registry verdict once projects are known', () => {
    expect(startupStatus(undefined, rail(true, true), 'error')).toBe('no projects found');
  });

  it('is empty once a conversation is selected', () => {
    expect(startupStatus(project, rail(true, false), 'error')).toBe('');
    expect(startupStatus(project, rail(true, true), 'connected')).toBe('');
  });
});
