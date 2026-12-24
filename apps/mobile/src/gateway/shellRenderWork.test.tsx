// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AsyncQuestionOwner } from '../questions/asyncQuestionOwner';
import type { WorkspaceMessage, WorkspaceProject } from '../workspace/workspaceTypes';
import type { OpenClawClient } from './OpenClawClient';
import { SessionRunRegistry } from './sessionRunRegistry';
import { useGatewayProjectImage } from './useGatewayProjectImage';
import { useStoppedRunNotices } from './useStoppedRunNotices';

const question = (key: string): WorkspaceMessage => ({ id: 'q-' + key, role: 'assistant', source: 'history', sessionKey: key, runId: 'run', text: 'Which?', asyncQuestion: { itemId: 'item-' + key, questions: [{ title: 'Which?', options: ['One', 'Two'] }] } });
const answer = (key: string): WorkspaceMessage => ({ id: 'a-' + key, role: 'user', source: 'history', sessionKey: key, text: '> Which?\n\nTwo' });

it('observes only the thread that changed, and every thread again once a fact changes', () => {
  const owner = new AsyncQuestionOwner(); const observe = vi.spyOn(owner, 'observe'); const same = (rows: WorkspaceMessage[]) => rows;
  const threads = Array.from({ length: 40 }, (_, index) => [question('t' + index)]);
  const notify = () => { for (const rows of threads) owner.observeTail(rows, same); };
  notify(); notify(); observe.mockClear();
  notify(); expect(observe).not.toHaveBeenCalled();
  owner.observeTail([], same); expect(observe).not.toHaveBeenCalled();
  threads[7] = [...threads[7]!, { id: 'note', role: 'assistant', source: 'live', sessionKey: 't7', text: 'more' }];
  notify(); expect(observe).toHaveBeenCalledTimes(1);
  threads[7] = [...threads[7]!, answer('t7')];
  notify(); expect(owner.view(question('t7'))?.state).toBe('confirmed');
  // Threads before the changed one were observed under the older facts, so the next notice reads them once more.
  observe.mockClear(); notify(); expect(observe).toHaveBeenCalledTimes(7);
  observe.mockClear(); notify(); expect(observe).not.toHaveBeenCalled();
});

it('does no project or stopped-run work for a render that changes neither', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const client = { imageConnectionKey: 'one', readProjectFile: vi.fn() } as unknown as OpenClawClient;
  const project = { id: 'p', sessionKey: 's', name: 'p', path: '~/p', branch: 'main', starred: false, threadCount: 1, state: 'idle' } as WorkspaceProject;
  const projects = { current: [project] }; const registry = new SessionRunRegistry(); const confirmed = vi.spyOn(registry, 'stopWasConfirmed');
  const messages: WorkspaceMessage[] = [{ id: 'session-failure:r', role: 'error', sessionKey: 's', runId: 'r', text: 'agent run aborted' }];
  const root = createRoot(document.createElement('div')); let resolver: unknown; let shown: WorkspaceMessage[] = [];
  function Probe({ tick }: { tick: number }) { void tick; resolver = useGatewayProjectImage(client, projects); shown = useStoppedRunNotices(messages, registry); return null; }
  try {
    await act(async () => root.render(<Probe tick={0} />)); const first = resolver; confirmed.mockClear();
    const stringify = vi.spyOn(JSON, 'stringify'); await act(async () => root.render(<Probe tick={1} />));
    expect(stringify).not.toHaveBeenCalled(); stringify.mockRestore();
    expect(confirmed).not.toHaveBeenCalled(); expect(resolver).toBe(first);
    projects.current = [{ ...project, updatedAt: 5 }]; await act(async () => root.render(<Probe tick={2} />)); expect(resolver).toBe(first);
    projects.current = [{ ...project, path: '~/moved' }]; await act(async () => root.render(<Probe tick={3} />)); expect(resolver).not.toBe(first);
    registry.registerRun('s', 'r'); registry.beginStopRequest('s', 'r')(true);
    await act(async () => root.render(<Probe tick={4} />)); expect(shown[0]!.text).toBe('Run stopped at your request.');
  } finally { await act(async () => root.unmount()); vi.unstubAllGlobals(); }
});
