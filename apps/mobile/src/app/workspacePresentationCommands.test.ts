import { describe, expect, it, vi } from 'vitest';
import { runWorkspacePresentationCommand, type WorkspacePresentationCommandContext } from './workspacePresentationCommands';

const context = () => ({
  applyTranscriptCommand: () => null, setStatus: vi.fn(), openUpdateNotes: () => 'update notes opened',
  openProjectFiles: vi.fn(), reloadProjects: vi.fn(), showShortcuts: vi.fn(), applyThreadSortCommand: () => '',
}) satisfies WorkspacePresentationCommandContext;

describe(':reload-projects', () => {
  it('runs the shell Projects refresh instead of reaching the Gateway as text', () => {
    const shell = context();
    expect(runWorkspacePresentationCommand(':reload-projects', shell)).toBe(true);
    expect(shell.reloadProjects).toHaveBeenCalledOnce();
  });

  it('rejects arguments without refreshing', () => {
    const shell = context();
    expect(runWorkspacePresentationCommand(':reload-projects now', shell)).toBe(true);
    expect(shell.reloadProjects).not.toHaveBeenCalled();
    expect(shell.setStatus).toHaveBeenCalledWith('usage: :reload-projects');
  });
});
