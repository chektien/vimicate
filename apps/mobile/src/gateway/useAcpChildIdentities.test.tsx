// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HistoryPublicationAuthority } from './historyPublicationAuthority';
import type { GatewayStatus, OpenClawClient } from './OpenClawClient';
import type { WorkspaceProject } from '../workspace/workspaceTypes';
import { useAcpChildIdentities } from './useAcpChildIdentities';

const childKey = 'agent:main:acp:00000000-0000-4000-8000-0000000000a1';
const otherChild = 'agent:main:acp:00000000-0000-4000-8000-0000000000b2';
const threadKey = 'agent:main:direct:vimicate-ios:project:example';
const acpChild = (sessionKey: string, sessionId: string): WorkspaceProject => ({ id: sessionKey, sessionKey, sessionId, name: 'review (Neon)', path: '~', branch: '—', starred: false, threadCount: 0, state: 'idle', agentRuntime: 'acpx' });
const thread: WorkspaceProject = { id: threadKey, sessionKey: threadKey, sessionId: 'root-1', name: 'example', path: '~', branch: '—', starred: false, threadCount: 1, state: 'idle', agentRuntime: 'codex', modelProvider: 'openai', model: 'gpt-6.2-sol' };
const identity = (sessionKey: string, sessionId: string) => ({ schemaVersion: 1, sessionKey, sessionId,
  identity: { provider: 'acp-antigravity', model: 'gemini-4-neon', modelRef: 'acp-antigravity/gemini-4-neon', runtime: 'acp-antigravity', thinking: 'high' } });
const unknownMethod = () => Object.assign(new Error('unknown method: vimicate.acp.identity'), { gatewayCode: 'INVALID_REQUEST' });

describe('ACP child identities per session generation', () => {
  let root: Root; let container: HTMLDivElement;
  let shown: WorkspaceProject[] = [];
  let projects: WorkspaceProject[]; let selectedKey: string; let status: GatewayStatus; let endpoint: string;
  let answer: (params: { sessionKey: string }) => unknown;
  let client: { status: GatewayStatus; connectionRevision: number; request: ReturnType<typeof vi.fn> };
  // A stable owner, like the workspace's scenePublicationAuthority ref.
  const scene = { current: new HistoryPublicationAuthority() };
  function Probe() { shown = useAcpChildIdentities(client as unknown as OpenClawClient, status, scene, endpoint, selectedKey, projects); return null; }
  const render = () => act(async () => { root.render(<Probe />); await vi.advanceTimersByTimeAsync(0); });
  const shownFor = (key: string) => shown.find(project => project.sessionKey === key)!;
  const calls = () => client.request.mock.calls.map(([method, params]) => `${method} ${(params as { sessionKey: string }).sessionKey}`);

  beforeEach(() => {
    vi.useFakeTimers(); vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    projects = [thread, acpChild(childKey, 'gen-1'), acpChild(otherChild, 'other-1')];
    selectedKey = childKey; status = 'connected'; endpoint = 'wss://gateway.example';
    answer = params => identity(params.sessionKey, params.sessionKey === childKey ? projects.find(project => project.sessionKey === childKey)!.sessionId! : 'other-1');
    client = { status: 'connected', connectionRevision: 1, request: vi.fn(async (_method: string, params: { sessionKey: string }) => answer(params)) };
    container = document.createElement('div'); document.body.append(container); root = createRoot(container);
  });
  afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('asks once for the selected child and shows its harness model, with no polling', async () => {
    await render();
    expect(calls()).toEqual([`vimicate.acp.identity ${childKey}`]);
    expect(shownFor(childKey)).toMatchObject({ agentRuntime: 'acp-antigravity', modelProvider: 'acp-antigravity', model: 'gemini-4-neon', thinkingLevel: 'high' });
    // Unselected children keep their ACP rows until selected.
    expect(shownFor(otherChild).model).toBeUndefined();
    // Re-renders, a session refresh with the same generation and the passing of time ask nothing more.
    projects = projects.map(project => ({ ...project })); await render();
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * 60_000); });
    expect(calls()).toHaveLength(1);
    expect(shownFor(childKey).model).toBe('gemini-4-neon');
  });

  it('asks again for a new generation and never applies the old answer to it', async () => {
    await render();
    let settle: (value: unknown) => void = () => undefined;
    answer = () => new Promise(resolve => { settle = resolve; });
    projects = [thread, acpChild(childKey, 'gen-2'), acpChild(otherChild, 'other-1')]; await render();
    expect(calls()).toEqual([`vimicate.acp.identity ${childKey}`, `vimicate.acp.identity ${childKey}`]);
    expect(shownFor(childKey).model).toBeUndefined();
    await act(async () => { settle(identity(childKey, 'gen-2')); await vi.advanceTimersByTimeAsync(0); });
    expect(shownFor(childKey).model).toBe('gemini-4-neon');
  });

  it('keeps the ACP fallback for an older plugin and does not ask it again on the same connection', async () => {
    answer = () => { throw unknownMethod(); };
    await render();
    expect(shownFor(childKey).agentRuntime).toBe('acpx');
    selectedKey = otherChild; await render();
    selectedKey = childKey; await render();
    expect(calls()).toHaveLength(1);
    // A reconnect may reach an updated plugin.
    client.connectionRevision = 2; status = 'disconnected'; await render(); status = 'connected'; await render();
    expect(calls()).toHaveLength(2);
  });

  it('retries a failed read on the next selection or reconnect, and leaves an unresolved child as ACP', async () => {
    answer = () => { throw new Error('vimicate.acp.identity timed out'); };
    await render();
    expect(shownFor(childKey).model).toBeUndefined();
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(calls()).toHaveLength(1);
    answer = params => ({ schemaVersion: 1, sessionKey: params.sessionKey });
    selectedKey = threadKey; await render(); selectedKey = childKey; await render();
    expect(calls()).toEqual([`vimicate.acp.identity ${childKey}`, `vimicate.acp.identity ${childKey}`]);
    expect(shownFor(childKey)).toMatchObject({ agentRuntime: 'acpx' });
    expect(shownFor(childKey).model).toBeUndefined();
    // A re-render or the passing of time does not ask again.
    projects = projects.map(project => ({ ...project })); await render();
    await act(async () => { await vi.advanceTimersByTimeAsync(5 * 60_000); });
    expect(calls()).toHaveLength(2);
  });

  it('asks again about a child that had no identity yet on its next selection or a reconnect', async () => {
    // Selected right after spawning, before acpx wrote the model: no identity yet.
    answer = params => ({ schemaVersion: 1, sessionKey: params.sessionKey });
    await render();
    expect(shownFor(childKey).model).toBeUndefined();
    // Once the record exists, selecting the child again resolves it.
    answer = params => identity(params.sessionKey, 'gen-1');
    selectedKey = threadKey; await render(); selectedKey = childKey; await render();
    expect(calls()).toHaveLength(2);
    expect(shownFor(childKey).model).toBe('gemini-4-neon');
    // A reconnect resolves it too, without a reselection.
    projects = [thread, acpChild(childKey, 'gen-2'), acpChild(otherChild, 'other-1')];
    answer = params => ({ schemaVersion: 1, sessionKey: params.sessionKey }); await render();
    expect(calls()).toHaveLength(3);
    answer = params => identity(params.sessionKey, 'gen-2');
    client.connectionRevision = 2; status = 'disconnected'; client.status = 'disconnected'; await render();
    status = 'connected'; client.status = 'connected'; await render();
    expect(calls()).toHaveLength(4);
    expect(shownFor(childKey).model).toBe('gemini-4-neon');
    // A resolved generation is not asked about again, even after another reconnect.
    client.connectionRevision = 3; await render();
    expect(calls()).toHaveLength(4);
  });

  it('asks again on a fast reconnect while the old connection\'s request is still pending', async () => {
    const pending: Array<(value: unknown) => void> = [];
    answer = () => new Promise(resolve => { pending.push(resolve); });
    await render();
    expect(calls()).toHaveLength(1);
    // The socket drops and comes back before the first request settles.
    client.connectionRevision = 2; status = 'disconnected'; client.status = 'disconnected'; await render();
    status = 'connected'; client.status = 'connected'; await render();
    expect(calls()).toHaveLength(2);
    // The old connection's reply is dropped; the new one applies.
    await act(async () => { pending[0]!(identity(childKey, 'gen-1')); await vi.advanceTimersByTimeAsync(0); });
    expect(shownFor(childKey).model).toBeUndefined();
    await act(async () => { pending[1]!(identity(childKey, 'gen-1')); await vi.advanceTimersByTimeAsync(0); });
    expect(shownFor(childKey).model).toBe('gemini-4-neon');
  });

  it('asks again when only the connection revision changed between renders', async () => {
    const pending: Array<(value: unknown) => void> = [];
    answer = () => new Promise(resolve => { pending.push(resolve); });
    await render();
    client.connectionRevision = 2; await render();
    expect(calls()).toHaveLength(2);
    await act(async () => { pending[1]!(identity(childKey, 'gen-1')); await vi.advanceTimersByTimeAsync(0); });
    expect(shownFor(childKey).model).toBe('gemini-4-neon');
  });

  it('never asks about ordinary threads, children of unknown generation or while disconnected', async () => {
    selectedKey = threadKey; await render();
    const { sessionId: _generation, ...unknownGeneration } = acpChild(childKey, 'gen-1');
    projects = [thread, unknownGeneration]; selectedKey = childKey; await render();
    projects = [thread, acpChild(childKey, 'gen-1')]; status = 'disconnected'; client.status = 'disconnected'; await render();
    expect(calls()).toEqual([]);
    expect(shown).toBe(projects);
    expect(shownFor(threadKey)).toBe(thread);
  });

  it('drops a reply that arrives after the connection changed', async () => {
    let settle: (value: unknown) => void = () => undefined;
    answer = () => new Promise(resolve => { settle = resolve; });
    await render();
    client.connectionRevision = 2;
    await act(async () => { settle(identity(childKey, 'gen-1')); await vi.advanceTimersByTimeAsync(0); });
    expect(shownFor(childKey).model).toBeUndefined();
  });
});
